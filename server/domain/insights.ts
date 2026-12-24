import { eq } from "drizzle-orm";
import { db, insightCache } from "../db/index.ts";
import { buildInsights, insightAlerts, type Insight } from "../../shared/insights.ts";
import { loadLedger, loadWorkspace, type LedgerRow, type Workspace } from "./data.ts";
import { syncVersion } from "./sync.ts";
import { announce } from "./notifications.ts";
import { monthOf, todayIST } from "../core/util.ts";
import { logError } from "../core/log.ts";

interface SlimInsightRow {
  id: number;
  month: string;
  balance: number;
  dueDate: string;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
}
type ServerInsight = Omit<Insight, "rows"> & { rows?: SlimInsightRow[] };

const slimRow = (r: LedgerRow): SlimInsightRow => ({
  id: r.id,
  month: r.month,
  balance: r.balance,
  dueDate: r.dueDate,
  tenantId: r.tenantId,
  tenantName: r.tenantName,
  tenantPhone: r.tenantPhone,
  unitLabel: r.unitLabel,
});

function slim(list: Insight<LedgerRow>[]): ServerInsight[] {
  return list.map(({ rows, ...rest }) => (rows ? { ...rest, rows: rows.map(slimRow) } : rest));
}

const LIMIT = 6;

interface InsightSet {
  day: string;
  month: string;
  version: number;
  cached: boolean;
  insights: ServerInsight[];
}

async function compute(ownerId: string, ws?: Workspace) {
  const today = todayIST();
  const month = monthOf(today);
  const rows = await loadLedger(ws ?? (await loadWorkspace(ownerId)));
  return {
    today,
    month,
    rows,
    insights: slim(buildInsights(rows, month, today, LIMIT)),
  };
}

async function store(ownerId: string, day: string, version: number, data: ServerInsight[]) {
  try {
    await db
      .insert(insightCache)
      .values({ ownerId, day, version, data, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: insightCache.ownerId,
        set: { day, version, data, updatedAt: new Date() },
      });
  } catch (e) {
    logError("insight cache write failed", e);
  }
}

export async function workspaceInsights(ownerId: string, opts: { fresh?: boolean } = {}): Promise<InsightSet> {
  const day = todayIST();
  const version = await syncVersion(ownerId);
  if (!opts.fresh) {
    const [hit] = await db.select().from(insightCache).where(eq(insightCache.ownerId, ownerId));
    if (hit && hit.day === day && hit.version === version)
      return {
        day,
        month: monthOf(day),
        version,
        cached: true,
        insights: hit.data as ServerInsight[],
      };
  }
  const r = await compute(ownerId);
  await store(ownerId, day, version, r.insights);
  return { day, month: r.month, version, cached: false, insights: r.insights };
}

export async function runInsightAlerts(ownerId: string): Promise<number> {
  const r = await compute(ownerId);
  await store(ownerId, r.today, await syncVersion(ownerId), r.insights);
  const alerts = insightAlerts(r.rows, r.month, r.today);
  if (!alerts.length) return 0;
  await announce(
    alerts.map((a) => ({
      ownerId,
      recipientId: ownerId,
      kind: a.kind === "dueTomorrow" ? ("insight_due" as const) : ("insight_late" as const),
      title: a.title,
      body: a.body,
      url: `/tenants/${a.row.tenantId}`,
      entity: "charge",
      entityId: a.row.id,
      dedupe: a.dedupe,
    })),
    false,
  );
  return alerts.length;
}
