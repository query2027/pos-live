import { and, desc, eq, gte, inArray, like } from "drizzle-orm";
import { activityLog, automations, db, type tenancies } from "../db/index.ts";
import { ensureReceipt } from "./documents.ts";
import { daysInMonth, monthOf } from "../core/util.ts";
import { logError } from "../core/log.ts";

export const FLOWS = {
  meter_to_bill: {
    title: "Add meter bills to rent",
    sub: "Readings you save add their bill to that month's rent. Staff readings wait for your approval first",
    defaultOn: true,
    defaults: {},
  },
  rent_reminders: {
    title: "Rent reminder queue",
    sub: "Lines up one-tap WhatsApp reminders before and after the due date",
    defaultOn: true,
    defaults: { daysBefore: 2, repeatEvery: 3 },
  },
  auto_receipts: {
    title: "Receipt for every payment",
    sub: "Issues a numbered PDF receipt the moment a payment is confirmed",
    defaultOn: true,
    defaults: {},
  },
  advance_rent: {
    title: "Advance rent",
    sub: "Tenants can pay several months at once, including months ahead (never past the lease end)",
    defaultOn: true,
    defaults: { maxMonthsAhead: 12 },
  },
  lease_alerts: {
    title: "Lease expiry alerts",
    sub: "Reminds you before a lease ends, and flags leases that ran past their end date",
    defaultOn: true,
    defaults: { first: 60, second: 30, last: 7 },
  },
  prorate: {
    title: "Pro-rate move-in and move-out",
    sub: "Charges only the days lived in during the first and last month",
    defaultOn: false,
    defaults: { method: 0 },
  },
  late_fees: {
    title: "Late fees",
    sub: "Adds a late fee to rent that is still unpaid after the grace period. You can waive any fee",
    defaultOn: false,
    defaults: { graceDays: 5, mode: 0, amount: 500, cap: 0 },
  },
  recurring_expenses: {
    title: "Recurring expenses",
    sub: "Logs society maintenance, taxes and other regular bills on their due date",
    defaultOn: true,
    defaults: {},
  },
} as const;
export type FlowKey = keyof typeof FLOWS;
const FLOW_KEYS = Object.keys(FLOWS) as FlowKey[];

interface FlowState {
  key: FlowKey;
  title: string;
  sub: string;
  enabled: boolean;
  config: Record<string, number>;
}

export async function loadFlows(ownerId: string): Promise<FlowState[]> {
  const rows = await db.select().from(automations).where(eq(automations.ownerId, ownerId));
  return FLOW_KEYS.map((key) => {
    const f = FLOWS[key];
    const r = rows.find((x) => x.name === key);
    return {
      key,
      title: f.title,
      sub: f.sub,
      enabled: r ? r.enabled : f.defaultOn,
      config: {
        ...f.defaults,
        ...((r?.config ?? {}) as Record<string, number>),
      },
    };
  });
}

export async function flow(ownerId: string, key: FlowKey) {
  return (await loadFlows(ownerId)).find((f) => f.key === key)!;
}

export async function saveFlow(ownerId: string, key: FlowKey, enabled: boolean, config: Record<string, number>) {
  await db
    .insert(automations)
    .values({ ownerId, name: key, enabled, config })
    .onConflictDoUpdate({
      target: [automations.ownerId, automations.name],
      set: { enabled, config },
    });
}

export async function logRun(ownerId: string, action: string, entity: string, entityId?: string | number) {
  await db.insert(activityLog).values({
    actorId: ownerId,
    action: `auto_${action}`,
    entity,
    entityId: entityId == null ? null : String(entityId),
  });
}

export async function recentRuns(ownerId: string, limit = 20) {
  return db
    .select()
    .from(activityLog)
    .where(and(eq(activityLog.actorId, ownerId), like(activityLog.action, "auto_%")))
    .orderBy(desc(activityLog.createdAt))
    .limit(limit);
}

export async function afterPaymentConfirmed(ownerId: string, paymentId: number) {
  try {
    if (!(await flow(ownerId, "auto_receipts")).enabled) return;
    const doc = await ensureReceipt(ownerId, paymentId);
    if (doc?.created) await logRun(ownerId, "receipt", "payment", paymentId);
  } catch (e) {
    logError("auto receipt failed", e);
  }
}

export async function recentlyReminded(ownerId: string, chargeIds: number[], days: number) {
  if (!chargeIds.length) return new Set<number>();
  const since = new Date(Date.now() - days * 86400000);
  const rows = await db
    .select({ entityId: activityLog.entityId })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.actorId, ownerId),
        eq(activityLog.action, "remind"),
        eq(activityLog.entity, "charge"),
        gte(activityLog.createdAt, since),
        inArray(activityLog.entityId, chargeIds.map(String)),
      ),
    );
  return new Set(rows.map((r) => Number(r.entityId)));
}

type Tenancy = typeof tenancies.$inferSelect;

interface ProrateRule {
  method: number;
}

export async function prorateRule(ownerId: string): Promise<ProrateRule | null> {
  const f = await flow(ownerId, "prorate");
  if (!f.enabled) return null;
  return { method: Number(f.config.method) === 1 ? 1 : 0 };
}

function proratedDays(month: string, startDate: string, moveOutDate: string | null): number | null {
  const dim = daysInMonth(month);
  const first = monthOf(startDate) === month ? Number(startDate.slice(8, 10)) : 1;
  const last = moveOutDate && monthOf(moveOutDate) === month ? Number(moveOutDate.slice(8, 10)) : dim;
  if (first === 1 && last === dim) return null;
  return Math.max(0, last - first + 1);
}

function proratedRent(rent: number, month: string, days: number, method: number): number {
  const dim = daysInMonth(month);
  if (days >= dim) return rent;
  const base = method === 1 ? 30 : dim;
  return Math.min(rent, Math.round((rent * Math.min(days, base)) / base));
}

export function chargeRent(t: Tenancy, month: string, rule: ProrateRule | null): { amount: number; rentPart: number | null; proratedDays: number | null } {
  if (!rule) return { amount: t.rent, rentPart: null, proratedDays: null };
  const days = proratedDays(month, t.startDate, t.moveOutDate ?? null);
  if (days === null) return { amount: t.rent, rentPart: null, proratedDays: null };
  const rentPart = proratedRent(t.rent, month, days, rule.method);
  if (rentPart === t.rent) return { amount: t.rent, rentPart: null, proratedDays: null };
  return { amount: rentPart, rentPart, proratedDays: days };
}

export function reproratedAmount(
  t: Pick<Tenancy, "rent" | "startDate"> & { moveOutDate: string | null },
  month: string,
  rule: ProrateRule | null,
): { rentPart: number; proratedDays: number } | null {
  if (!rule) return null;
  const days = proratedDays(month, t.startDate, t.moveOutDate);
  if (days === null) return null;
  const rentPart = proratedRent(t.rent, month, days, rule.method);
  return rentPart === t.rent ? null : { rentPart, proratedDays: days };
}
