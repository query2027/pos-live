import { and, eq, inArray, desc, sql, asc } from "drizzle-orm";
import {
  db,
  properties,
  units,
  tenants,
  tenancies,
  charges,
  payments,
  paymentBatches,
  activityLog,
  leaseTerms,
  profiles,
  unitReceipts,
  inTransaction,
  lockRows,
  transaction,
  type Executor,
  type Tx,
} from "../db/index.ts";
import { addMonths, chargeDueDate, computeStatus, groupBy, monthOf, todayIST } from "../core/util.ts";
import { chargeRent, prorateRule } from "./automations.ts";
import { proofUrls } from "./proofs.ts";
import { UTR_SQL_KEY, utrKeyOf } from "../../shared/validate.ts";

export async function logActivity(actorId: string, action: string, entity: string, entityId?: string | number) {
  await db.insert(activityLog).values({
    actorId,
    action,
    entity,
    entityId: entityId == null ? null : String(entityId),
  });
}

export async function loadWorkspace(ownerId: string) {
  const props = await db.select().from(properties).where(eq(properties.ownerId, ownerId)).orderBy(properties.id);
  const propIds = props.map((p) => p.id);
  const unitRows = propIds.length ? await db.select().from(units).where(inArray(units.propertyId, propIds)).orderBy(units.id) : [];
  const unitIds = unitRows.map((u) => u.id);
  const tenancyRows = unitIds.length ? await db.select().from(tenancies).where(inArray(tenancies.unitId, unitIds)).orderBy(desc(tenancies.startDate)) : [];
  const tenantRows = await db.select().from(tenants).where(eq(tenants.ownerId, ownerId)).orderBy(tenants.fullName);
  return { props, unitRows, tenancyRows, tenantRows };
}
export type Workspace = Awaited<ReturnType<typeof loadWorkspace>>;

const lastEnsured = new Map<string, number>();

function lastBilledMonth(t: Workspace["tenancyRows"][number], current: string): string {
  return t.moveOutDate && monthOf(t.moveOutDate) < current ? monthOf(t.moveOutDate) : current;
}

export function isHoldover(t: { status: string; endDate: string | null; moveOutDate?: string | null }, today = todayIST()) {
  return t.status === "active" && !!t.endDate && t.endDate < today && !t.moveOutDate;
}

async function endMovedOutTenancies(ws: Workspace, today = todayIST()): Promise<number> {
  const due = ws.tenancyRows.filter((t) => t.status === "active" && !!t.moveOutDate && t.moveOutDate < today);
  if (!due.length) return 0;
  const ended = await db
    .update(tenancies)
    .set({ status: "ended" })
    .where(
      and(
        inArray(
          tenancies.id,
          due.map((t) => t.id),
        ),
        eq(tenancies.status, "active"),
      ),
    )
    .returning({ id: tenancies.id });
  const ids = new Set(ended.map((r) => r.id));
  for (const t of ws.tenancyRows) if (ids.has(t.id)) t.status = "ended";
  return ended.length;
}

export async function ensureCharges(ownerId: string, ws?: Workspace, force = false): Promise<number> {
  const now = Date.now();
  if (!force && (lastEnsured.get(ownerId) ?? 0) > now - 60_000) {
    if (ws) await endMovedOutTenancies(ws);
    return 0;
  }
  lastEnsured.set(ownerId, now);
  try {
    const w = ws ?? (await loadWorkspace(ownerId));
    const created = await createMissingCharges(ownerId, w);
    await endMovedOutTenancies(w);
    return created;
  } catch (e) {
    lastEnsured.delete(ownerId);
    throw e;
  }
}

const CHARGES_PER_INSERT = 500;

async function createMissingCharges(ownerId: string, w: Workspace): Promise<number> {
  const current = monthOf(todayIST());
  const rule = await prorateRule(ownerId);
  const activeIds = w.tenancyRows.filter((t) => t.status === "active").map((t) => t.id);
  if (!activeIds.length) return 0;
  const terms = await db
    .select({
      tenancyId: leaseTerms.tenancyId,
      startDate: leaseTerms.startDate,
      rent: leaseTerms.rent,
    })
    .from(leaseTerms)
    .where(inArray(leaseTerms.tenancyId, activeIds))
    .orderBy(leaseTerms.startDate, leaseTerms.id);
  const billed = await db.select({ tenancyId: charges.tenancyId, month: charges.month }).from(charges).where(inArray(charges.tenancyId, activeIds));
  const have = new Set(billed.map((c) => `${c.tenancyId}:${c.month}`));
  const rows: (typeof charges.$inferInsert)[] = [];
  for (const t of w.tenancyRows) {
    if (t.status !== "active") continue;
    let m = monthOf(t.startDate);
    const last = lastBilledMonth(t, current);
    const mine = terms.filter((x) => x.tenancyId === t.id);
    if (m < addMonths(last, -23)) m = addMonths(last, -23);
    for (; m <= last; m = addMonths(m, 1)) {
      if (have.has(`${t.id}:${m}`)) continue;
      rows.push({
        tenancyId: t.id,
        month: m,
        ...chargeRent({ ...t, rent: rentForMonth(t.rent, mine, m) }, m, rule),
        dueDate: chargeDueDate(m, t.dueDay, t.startDate),
        status: "due",
      });
    }
  }
  let created = 0;
  for (let i = 0; i < rows.length; i += CHARGES_PER_INSERT) {
    const added = await db
      .insert(charges)
      .values(rows.slice(i, i + CHARGES_PER_INSERT))
      .onConflictDoNothing()
      .returning({ id: charges.id });
    created += added.length;
  }
  return created;
}

function rentForMonth(current: number, terms: { startDate: string; rent: number }[], month: string): number {
  let rent: number | null = null;
  for (const x of terms) if (monthOf(x.startDate) <= month) rent = x.rent;
  return rent ?? current;
}

export interface LedgerRow {
  id: number;
  month: string;
  amount: number;
  extra: number;
  fees: number;
  rentPart: number | null;
  proratedDays: number | null;
  dueDate: string;
  status: string;
  paid: number;
  pending: number;
  balance: number;
  overdue: boolean;
  tenancyId: number;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitId: number;
  unitLabel: string;
  propertyId: number;
  propertyName: string;
  payments: {
    id: number;
    amount: number;
    method: string;
    utr: string;
    status: string;
    paidOn: string;
    note: string;
    createdAt: string;
    voidReason: string;
    voidedAt: string | null;
    batchId: number | null;
    batch: PaymentBatchInfo | null;
    proofUrl: string | null;
    duplicateUtrOn?: string | null;
  }[];
}

interface PaymentBatchInfo {
  id: number;
  amount: number;
  months: number;
  from: string;
  to: string;
  status: string;
}

export async function loadLedger(ws: Workspace, opts: { tenancyIds?: number[]; month?: string } = {}): Promise<LedgerRow[]> {
  const ids = opts.tenancyIds ?? ws.tenancyRows.map((t) => t.id);
  if (!ids.length) return [];
  const where = opts.month ? and(inArray(charges.tenancyId, ids), eq(charges.month, opts.month)) : inArray(charges.tenancyId, ids);
  const chargeRows = await db.select().from(charges).where(where).orderBy(desc(charges.month));
  const chargeIds = chargeRows.map((c) => c.id);
  const payRows = chargeIds.length ? await db.select().from(payments).where(inArray(payments.chargeId, chargeIds)).orderBy(desc(payments.createdAt)) : [];
  const batches = await batchInfo([...new Set(payRows.map((p) => p.batchId).filter((x): x is number => x != null))]);
  const proofs = await proofUrls(payRows.map((p) => p.id));
  const ownerId = ws.props[0]?.ownerId;
  const dupUtr = ownerId
    ? await duplicateUtrDates(
        ownerId,
        payRows.filter((p) => p.status === "pending"),
      )
    : new Map<number, string>();
  const today = todayIST();
  const paysByCharge = groupBy(payRows, (p) => p.chargeId);
  const tenancyById = new Map(ws.tenancyRows.map((t) => [t.id, t]));
  const unitById = new Map(ws.unitRows.map((u) => [u.id, u]));
  const propById = new Map(ws.props.map((p) => [p.id, p]));
  const tenantById = new Map(ws.tenantRows.map((t) => [t.id, t]));
  return chargeRows.map((c) => {
    const pays = paysByCharge.get(c.id) ?? [];
    const s = computeStatus(c, pays, today);
    const tn = tenancyById.get(c.tenancyId)!;
    const u = unitById.get(tn.unitId)!;
    const p = propById.get(u.propertyId)!;
    const tt = tenantById.get(tn.tenantId);
    return {
      id: c.id,
      month: c.month,
      amount: c.amount,
      extra: c.extra,
      fees: c.fees ?? 0,
      rentPart: c.rentPart ?? null,
      proratedDays: c.proratedDays ?? null,
      dueDate: c.dueDate,
      ...s,
      tenancyId: tn.id,
      tenantId: tn.tenantId,
      tenantName: tt?.fullName ?? "Tenant",
      tenantPhone: tt?.phone ?? "",
      unitId: u.id,
      unitLabel: u.label,
      propertyId: p.id,
      propertyName: p.name,
      payments: pays.map((x) => ({
        id: x.id,
        amount: x.amount,
        method: x.method,
        utr: x.utr,
        status: x.status,
        paidOn: x.paidOn,
        note: x.note,
        createdAt: x.createdAt.toISOString(),
        voidReason: x.voidReason,
        voidedAt: x.voidedAt ? x.voidedAt.toISOString() : null,
        batchId: x.batchId ?? null,
        batch: x.batchId != null ? (batches.get(x.batchId) ?? null) : null,
        proofUrl: proofs.get(x.id) ?? null,
        duplicateUtrOn: dupUtr.get(x.id) ?? null,
      })),
    };
  });
}

export async function batchInfo(ids: number[]): Promise<Map<number, PaymentBatchInfo>> {
  const out = new Map<number, PaymentBatchInfo>();
  if (!ids.length) return out;
  const [rows, spans] = await db.batch([
    db.select().from(paymentBatches).where(inArray(paymentBatches.id, ids)),
    db
      .select({
        batchId: payments.batchId,
        from: sql<string>`min(${charges.month})`,
        to: sql<string>`max(${charges.month})`,
      })
      .from(payments)
      .innerJoin(charges, eq(payments.chargeId, charges.id))
      .where(inArray(payments.batchId, ids))
      .groupBy(payments.batchId),
  ]);
  for (const b of rows) {
    const s = spans.find((x) => x.batchId === b.id);
    out.set(b.id, {
      id: b.id,
      amount: b.amount,
      months: b.months,
      from: s?.from ?? "",
      to: s?.to ?? "",
      status: b.status,
    });
  }
  return out;
}

export async function syncChargeStatuses(tenancyId: number, months: string[]) {
  if (!months.length) return;
  const rows = await db
    .select()
    .from(charges)
    .where(and(eq(charges.tenancyId, tenancyId), inArray(charges.month, months)));
  if (!rows.length) return;
  const pays = await db
    .select({
      chargeId: payments.chargeId,
      amount: payments.amount,
      status: payments.status,
    })
    .from(payments)
    .where(
      inArray(
        payments.chargeId,
        rows.map((r) => r.id),
      ),
    );
  const updates = rows
    .map((c) => ({
      c,
      status: computeStatus(
        c,
        pays.filter((p) => p.chargeId === c.id),
      ).status,
    }))
    .filter((x) => x.status !== x.c.status)
    .map((x) => db.update(charges).set({ status: x.status }).where(eq(charges.id, x.c.id)));
  if (updates.length) await db.batch(updates as unknown as Parameters<typeof db.batch>[0]);
}

export async function syncChargeStatus(chargeId: number, ex: Executor = db) {
  const [c] = await ex.select().from(charges).where(eq(charges.id, chargeId));
  if (!c) return;
  const pays = await ex.select().from(payments).where(eq(payments.chargeId, chargeId));
  const { status } = computeStatus(c, pays);
  if (status !== c.status) await ex.update(charges).set({ status }).where(eq(charges.id, chargeId));
}

export async function lockCharge(_tx: Tx, chargeId: number) {
  if (inTransaction()) await lockRows("charges", [chargeId]);
  const [c] = await db.select().from(charges).where(eq(charges.id, chargeId));
  if (!c) return null;
  const pays = await db.select({ amount: payments.amount, status: payments.status }).from(payments).where(eq(payments.chargeId, chargeId));
  return { charge: c, ...computeStatus(c, pays) };
}

const dueNow = (chargeId: number) =>
  sql`((select ${charges.amount} from ${charges} where ${charges.id} = ${chargeId}) - coalesce((select sum(p2.amount) from ${payments} p2 where p2.charge_id = ${chargeId} and p2.status = 'confirmed'), 0))`;

export async function insertPaymentIfDue(v: typeof payments.$inferInsert, opts: { noPending?: boolean } = {}): Promise<number | null> {
  const noPending = opts.noPending ? sql` and not exists (select 1 from ${payments} p3 where p3.charge_id = ${v.chargeId} and p3.status = 'pending')` : sql``;
  return transaction(async () => {
    await lockRows("charges", [v.chargeId]);
    const rows = await db.all<{ id: number }>(sql`
      insert into ${payments} (charge_id, amount, method, utr, status, recorded_by, paid_on, note, created_at)
      select ${v.chargeId}, ${v.amount}, ${v.method}, ${v.utr ?? ""}, ${v.status ?? "confirmed"}, ${v.recordedBy ?? null},
        ${v.paidOn}, ${v.note ?? ""}, ${new Date().toISOString()}::timestamptz
      where ${dueNow(v.chargeId)} >= ${v.amount}${noPending}
      returning id`);
    return rows[0]?.id ?? null;
  });
}

export async function settlePendingPayment(paymentId: number, chargeId: number, action: "confirm" | "reject"): Promise<boolean> {
  const fits = action === "confirm" ? sql` and amount <= ${dueNow(chargeId)}` : sql``;
  return transaction(async () => {
    await lockRows("charges", [chargeId]);
    const rows = await db.all<{ id: number }>(sql`
      update ${payments} set status = ${action === "confirm" ? "confirmed" : "rejected"}
      where id = ${paymentId} and charge_id = ${chargeId} and status = 'pending'${fits}
      returning id`);
    return rows.length > 0;
  });
}

export function activeTenancyByUnit(ws: Workspace) {
  const m = new Map<number, Workspace["tenancyRows"][number]>();
  for (const t of ws.tenancyRows) if (t.status === "active" && !m.has(t.unitId)) m.set(t.unitId, t);
  return m;
}

type TenantView = { role: string; tenantIds: number[] };

export const tenantTenancies = (ws: Workspace, a: Pick<TenantView, "tenantIds">) => ws.tenancyRows.filter((t) => a.tenantIds.includes(t.tenantId));

export const tenancyIdsForTenant = (ws: Workspace, a: Pick<TenantView, "tenantIds">) => tenantTenancies(ws, a).map((t) => t.id);

export function visibleTenancy(ws: Workspace, a: TenantView, id: number): Workspace["tenancyRows"][number] | null {
  const tn = ws.tenancyRows.find((t) => t.id === id);
  return tn && (a.role !== "tenant" || a.tenantIds.includes(tn.tenantId)) ? tn : null;
}

export async function ownerProfile(ownerId: string) {
  const [p] = await db.select().from(profiles).where(eq(profiles.id, ownerId));
  return p;
}

const utrKey = sql.raw(UTR_SQL_KEY(`"payments"."utr"`));

function usesOf(ownerId: string, keys: string[]) {
  return db
    .select({
      id: payments.id,
      key: sql<string>`${utrKey}`,
      batchId: payments.batchId,
      paidOn: payments.paidOn,
    })
    .from(payments)
    .innerJoin(charges, eq(payments.chargeId, charges.id))
    .innerJoin(tenancies, eq(charges.tenancyId, tenancies.id))
    .innerJoin(units, eq(tenancies.unitId, units.id))
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .where(and(eq(properties.ownerId, ownerId), inArray(payments.status, ["pending", "confirmed"]), sql`${payments.utr} <> ''`, inArray(utrKey, keys)))
    .orderBy(asc(payments.createdAt), asc(payments.id));
}

export async function earlierUtrUse(ownerId: string, utr: string): Promise<{ id: number; paidOn: string } | null> {
  if (!utr) return null;
  const [first] = await usesOf(ownerId, [utr]).limit(1);
  if (first) return { id: first.id, paidOn: first.paidOn };
  const key = utrKeyOf(utr);
  const [other] = await db
    .select({ id: unitReceipts.id, paidOn: unitReceipts.paidOn })
    .from(unitReceipts)
    .where(and(eq(unitReceipts.ownerId, ownerId), eq(unitReceipts.status, "confirmed"), sql`${sql.raw(UTR_SQL_KEY(`"unit_receipts"."utr"`))} = ${key}`))
    .limit(1);
  return other ? { id: other.id, paidOn: other.paidOn } : null;
}

async function duplicateUtrDates(ownerId: string, rows: { id: number; utr: string; batchId: number | null }[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const wanted = rows.filter((r) => utrKeyOf(r.utr));
  if (!wanted.length) return out;
  const uses = await usesOf(ownerId, [...new Set(wanted.map((r) => utrKeyOf(r.utr)))]);
  for (const r of wanted) {
    const k = utrKeyOf(r.utr);
    const other = uses.find((u) => u.key === k && u.id !== r.id && (r.batchId === null || u.batchId !== r.batchId));
    if (other) out.set(r.id, other.paidOn);
  }
  return out;
}
