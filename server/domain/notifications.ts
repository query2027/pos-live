import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { charges, db, notifications, profiles, pushSubscriptions, tenancies, tenants, units, runAfterResponse } from "../db/index.ts";
import { env, groupBy } from "../core/util.ts";
import { clip } from "../../shared/validate.ts";
import { firstName, monthMedium, rupees } from "../../shared/format.ts";
import { sendPush, vapidKeys } from "../core/webpush.ts";
import { logError } from "../core/log.ts";

type NotifyKind =
  | "payment_claim"
  | "payment_confirmed"
  | "payment_rejected"
  | "request_new"
  | "request_urgent"
  | "request_assigned"
  | "request_update"
  | "lease_expiry"
  | "lease_holdover"
  | "lease_renewed"
  | "settlement"
  | "late_fee"
  | "rent_due"
  | "insight_due"
  | "insight_late"
  | "expense_pending"
  | "meter_pending"
  | "recurring_expense"
  | "account_deletion"
  | "upi_changed"
  | "reset_link"
  | "push_test";

export interface NotifyInput {
  ownerId: string;
  recipientId: string;
  kind: NotifyKind;
  title: string;
  body?: string;
  url?: string;
  entity?: string;
  entityId?: string | number;
  dedupe: string;
}

export async function notify(items: NotifyInput[]): Promise<number[]> {
  const rows = items
    .filter((i) => i.recipientId)
    .map((i) => ({
      ownerId: i.ownerId,
      recipientId: i.recipientId,
      kind: i.kind,
      title: clip(i.title, 140),
      body: clip(i.body ?? "", 400),
      url: i.url ?? "/",
      entity: i.entity ?? "",
      entityId: i.entityId == null ? null : String(i.entityId),
      dedupeKey: `${i.dedupe}:${i.recipientId}`.slice(0, 200),
    }));
  if (!rows.length) return [];
  try {
    const out: number[] = [];
    for (let k = 0; k < rows.length; k += 9) {
      const r = await db
        .insert(notifications)
        .values(rows.slice(k, k + 9))
        .onConflictDoNothing()
        .returning({ id: notifications.id });
      out.push(...r.map((x) => x.id));
    }
    return out;
  } catch (e) {
    logError("notify failed", e);
    return [];
  }
}

export async function workspaceManagers(ownerId: string, withStaff = false): Promise<string[]> {
  if (!withStaff) return [ownerId];
  const rows = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(and(eq(profiles.ownerId, ownerId), inArray(profiles.role, ["owner", "staff"]), isNull(profiles.deletedAt)));
  return [...new Set([ownerId, ...rows.map((r) => r.id)])];
}

export async function tenantRecipients(tenantIds: number[]): Promise<string[]> {
  if (!tenantIds.length) return [];
  const rows = await db.select({ userId: tenants.userId }).from(tenants).where(inArray(tenants.id, tenantIds));
  return rows.map((r) => r.userId).filter((x): x is string => !!x);
}

const MAX_PUSHES_PER_RUN = 25;

export function planPushes<N extends { recipientId: string }, S extends { userId: string }>(
  items: N[],
  subs: S[],
  budget: number,
): { item: N; targets: S[] }[] {
  const byUser = groupBy(subs, (s) => s.userId);
  const plan: { item: N; targets: S[] }[] = [];
  let left = budget;
  for (const item of items) {
    const targets = byUser.get(item.recipientId) ?? [];
    if (targets.length > left && left < budget) break;
    plan.push({ item, targets: targets.slice(0, left) });
    left -= Math.min(targets.length, left);
  }
  return plan;
}

function pushSubject() {
  const explicit = env("VAPID_SUBJECT") ?? env("APP_URL");
  return explicit && /^(https:|mailto:)/.test(explicit) ? explicit : "mailto:push@pos-app.in";
}

export async function sendPendingPushes(ownerId: string): Promise<number> {
  try {
    const rows = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.ownerId, ownerId), isNull(notifications.pushedAt), gt(notifications.createdAt, new Date(Date.now() - 2 * 86_400_000))))
      .orderBy(notifications.id)
      .limit(MAX_PUSHES_PER_RUN);
    if (!rows.length) return 0;
    const subs = await db
      .select()
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, [...new Set(rows.map((r) => r.recipientId))]));
    const plan = planPushes(rows, subs, MAX_PUSHES_PER_RUN);
    if (subs.length) await vapidKeys();
    const claimed = await db
      .update(notifications)
      .set({ pushedAt: new Date() })
      .where(
        and(
          inArray(
            notifications.id,
            plan.map((p) => p.item.id),
          ),
          isNull(notifications.pushedAt),
        ),
      )
      .returning({ id: notifications.id });
    const mine = new Set(claimed.map((r) => r.id));
    const subject = pushSubject();
    let sent = 0;
    const gone = new Set<number>();
    for (const { item: n, targets } of plan) {
      if (!mine.has(n.id)) continue;
      for (const s of targets) {
        if (gone.has(s.id)) continue;
        const r = await sendPush(
          s,
          {
            title: n.title,
            body: n.body,
            url: n.url,
            tag: `${n.kind}:${n.entityId ?? n.id}`,
            id: n.id,
          },
          subject,
        );
        if (r === "sent") sent++;
        if (r === "gone") gone.add(s.id);
      }
    }
    if (gone.size) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, [...gone]));
    return sent;
  } catch (e) {
    logError("push delivery failed", e);
    return 0;
  }
}

export async function announce(items: NotifyInput[], defer = true): Promise<void> {
  const created = await notify(items);
  if (!created.length) return;
  const owners = [...new Set(items.map((i) => i.ownerId))];
  const work = Promise.all(owners.map((o) => sendPendingPushes(o))).then(() => undefined);
  const deferred = defer && runAfterResponse(work.catch((e) => logError("push delivery failed", e)));
  if (!deferred) await work;
}

export async function paymentNotice(
  ownerId: string,
  e: {
    event: "claim" | "confirmed" | "rejected";
    chargeId?: number;
    tenancyId?: number;
    amount: number;
    months?: number;
    ref: string | number;
  },
): Promise<NotifyInput[]> {
  try {
    const base = db
      .select({
        tenancyId: tenancies.id,
        tenantId: tenancies.tenantId,
        tenantName: tenants.fullName,
        unitLabel: units.label,
        month: charges.month,
      })
      .from(tenancies)
      .innerJoin(tenants, eq(tenancies.tenantId, tenants.id))
      .innerJoin(units, eq(tenancies.unitId, units.id))
      .leftJoin(charges, eq(charges.tenancyId, tenancies.id));
    const [row] = e.chargeId
      ? await base.where(eq(charges.id, e.chargeId)).limit(1)
      : e.tenancyId
        ? await base.where(eq(tenancies.id, e.tenancyId)).limit(1)
        : [];
    if (!row) return [];
    const what = e.months && e.months > 1 ? `${e.months} months` : e.chargeId && row.month ? monthMedium(row.month) : "rent";
    const first = firstName(row.tenantName || "") || "Your tenant";
    if (e.event === "claim") {
      const recipients = await workspaceManagers(ownerId);
      return recipients.map((recipientId) => ({
        ownerId,
        recipientId,
        kind: "payment_claim" as const,
        title: `${first} says they paid ${rupees(e.amount)}`,
        body: `${row.unitLabel} · ${what}. Check your bank or UPI app, then confirm.`,
        url: "/rent",
        entity: "payment",
        entityId: e.ref,
        dedupe: `payment_claim:${e.ref}`,
      }));
    }
    const recipients = await tenantRecipients([row.tenantId]);
    return recipients.map((recipientId) => ({
      ownerId,
      recipientId,
      kind: e.event === "confirmed" ? ("payment_confirmed" as const) : ("payment_rejected" as const),
      title: e.event === "confirmed" ? `Payment of ${rupees(e.amount)} confirmed` : "Your owner couldn't find a payment",
      body:
        e.event === "confirmed"
          ? `For ${what}. Your receipt is in History.`
          : `${rupees(e.amount)} for ${what} wasn't received. Check the UPI app and tell your owner again.`,
      url: e.event === "confirmed" ? "/history" : "/",
      entity: "payment",
      entityId: e.ref,
      dedupe: `payment_${e.event}:${e.ref}`,
    }));
  } catch (err) {
    logError("payment notice failed", err);
    return [];
  }
}
