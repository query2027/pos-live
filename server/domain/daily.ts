import { bumpSync } from "./sync.ts";
import { eq, lt } from "drizzle-orm";
import { db, passwordResets, profiles, sessions } from "../db/index.ts";
import { ensureCharges, loadLedger, loadWorkspace } from "./data.ts";
import { flow, logRun, recentlyReminded } from "./automations.ts";
import { inReminderWindow, reminderReason } from "./billing.ts";
import { runLeaseAlerts } from "./leases.ts";
import { applyLateFees } from "./fees.ts";
import { generateRecurringExpenses } from "./recurring.ts";
import { sendPendingPushes } from "./notifications.ts";
import { runInsightAlerts } from "./insights.ts";
import { pruneRateLimits } from "../core/http.ts";
import { bucketState, storageConfigured } from "../core/supabase.ts";
import { pruneTrustData, type TrustPruneCounts } from "./trust.ts";
import { processAccountDeletions } from "./dataRights.ts";
import { todayIST, env } from "../core/util.ts";
import { logError } from "../core/log.ts";

export async function reminderQueue(ownerId: string) {
  const f = await flow(ownerId, "rent_reminders");
  if (!f.enabled) return { enabled: false, items: [] as ReturnType<typeof slimReminder>[] };
  const ws = await loadWorkspace(ownerId);
  await ensureCharges(ownerId, ws);
  const today = todayIST();
  const before = Number(f.config.daysBefore ?? 2);
  const ledger = (await loadLedger(ws)).filter((r) => inReminderWindow(r, today, before));
  const done = await recentlyReminded(
    ownerId,
    ledger.map((r) => r.id),
    Number(f.config.repeatEvery ?? 3),
  );
  return {
    enabled: true,
    items: ledger
      .filter((r) => !done.has(r.id))
      .sort((x, y) => x.dueDate.localeCompare(y.dueDate))
      .map((r) => slimReminder(r, today)),
  };
}
function slimReminder(r: Awaited<ReturnType<typeof loadLedger>>[number], today: string) {
  return {
    id: r.id,
    month: r.month,
    balance: r.balance,
    dueDate: r.dueDate,
    tenantId: r.tenantId,
    tenantName: r.tenantName,
    tenantPhone: r.tenantPhone,
    unitLabel: r.unitLabel,
    overdue: r.overdue,
    reason: reminderReason(r.dueDate, today),
  };
}

export async function runDailyForOwner(ownerId: string) {
  let r: Awaited<ReturnType<typeof dailyCycle>>;
  try {
    r = await dailyCycle(ownerId);
  } finally {
    await bumpSync(ownerId);
  }
  let insights = 0;
  try {
    insights = await runInsightAlerts(ownerId);
  } catch (e) {
    logError("daily step insights failed", e);
  }
  return { ...r, insights };
}

async function dailyCycle(ownerId: string) {
  const ws = await loadWorkspace(ownerId);
  const before = ws.tenancyRows.filter((t) => t.status === "active").length;
  const n = await ensureCharges(ownerId, ws, true);
  const ended = before - ws.tenancyRows.filter((t) => t.status === "active").length;
  if (n) await logRun(ownerId, "charges", "month", n);
  if (ended) await logRun(ownerId, "end_tenancy", "tenancy", ended);
  const q = await reminderQueue(ownerId);
  if (q.enabled && q.items.length) await logRun(ownerId, "reminders", "queue", q.items.length);
  const step = async (name: string, run: () => Promise<number>) => {
    try {
      return await run();
    } catch (e) {
      logError(`daily step ${name} failed`, e);
      return 0;
    }
  };
  const fees = await step("late_fees", () => applyLateFees(ownerId, ws));
  if (fees) await logRun(ownerId, "late_fee", "charge", fees);
  const recurring = await step("recurring", () => generateRecurringExpenses(ownerId));
  if (recurring) await logRun(ownerId, "recurring_expense", "expense", recurring);
  const alerts = await step("lease_alerts", () => runLeaseAlerts(ownerId, ws));
  if (alerts) await logRun(ownerId, "lease_alert", "tenancy", alerts);
  const pushed = await step("push", () => sendPendingPushes(ownerId));
  return { created: n, ended, fees, recurring, alerts, pushed };
}

export async function ownerIds(): Promise<string[]> {
  const rows = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.role, "owner"));
  return rows.map((r) => r.id);
}

export async function pruneExpired(now = Date.now()) {
  let pruned = 0;
  try {
    pruned = await pruneRateLimits(new Date(now - 2 * 24 * 60 * 60_000));
    await db.delete(sessions).where(lt(sessions.expiresAt, new Date(now)));
    await db.delete(passwordResets).where(lt(passwordResets.expiresAt, new Date(now - 86_400_000)));
  } catch (e) {
    logError("pruning failed", e);
  }
  let trust: TrustPruneCounts = { clientErrors: 0, feedback: 0, deletionRequests: 0 };
  try {
    trust = await pruneTrustData(now);
  } catch (e) {
    logError("trust data pruning failed", e);
  }
  return { pruned, trust };
}

export async function runAccountDeletions(now = Date.now()) {
  try {
    return await processAccountDeletions(now);
  } catch (e) {
    logError("account deletion queue failed", e);
    return { done: 0, failed: 0 };
  }
}

async function checkPhotoBucket() {
  if (!storageConfigured()) return "off" as const;
  try {
    const state = await bucketState();
    if (state === "public") logError("SECURITY: the photo bucket is public; make it private in Supabase Storage");
    return state;
  } catch (e) {
    logError("photo bucket check failed", e);
    return "unknown" as const;
  }
}

export async function runDailyCycle() {
  const photoBucket = await checkPhotoBucket();
  const deletions = await runAccountDeletions();
  const owners = await ownerIds();
  let created = 0;
  let endedTotal = 0;
  let failedOwners = 0;
  const n = Number(env("DAILY_CONCURRENCY"));
  const width = Number.isInteger(n) && n >= 1 && n <= 10 ? n : 3;
  let next = 0;
  const worker = async () => {
    while (next < owners.length) {
      const id = owners[next++];
      try {
        const r = await runDailyForOwner(id);
        created += r.created;
        endedTotal += r.ended;
      } catch (e) {
        failedOwners++;
        logError("daily cycle failed for a workspace", e);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(width, owners.length) }, worker));
  const { pruned, trust } = await pruneExpired();
  return {
    ok: true,
    workspaces: owners.length,
    failedOwners,
    created,
    ended: endedTotal,
    pruned,
    trust,
    deletions,
    photoBucket,
  };
}
