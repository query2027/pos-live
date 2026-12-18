import type { Hono } from "hono";
import { and, eq, inArray, desc, or } from "drizzle-orm";
import { db, properties, units, tenancies, charges, payments, maintenanceRequests, expenses } from "../db/index.ts";
import { actorOf, roles, type Env, canReadLedger, type Actor } from "../core/auth.ts";
import {
  activeTenancyByUnit,
  ensureCharges,
  loadLedger,
  loadWorkspace,
  insertPaymentIfDue,
  isHoldover,
  lockCharge,
  logActivity,
  settlePendingPayment,
  ownerProfile,
  syncChargeStatus,
  type Workspace,
  earlierUtrUse,
} from "../domain/data.ts";
import { body } from "../core/http.ts";
import { attachProofFromBody } from "./proofs.ts";
import { buildRound, followUpsFor } from "../domain/collections.ts";
import { deleteRejectedBatch, ownedBatch, settleBatch, voidBatch } from "../domain/payments.ts";
import { afterPaymentConfirmed } from "../domain/automations.ts";
import { announce, paymentNotice } from "../domain/notifications.ts";
import { normalizeUtr, paymentDateProblem, UTR_USED } from "../../shared/validate.ts";
import { addDays, cleanInt, cleanStr, monthOf, oneOf, todayIST, idParam, optionalDate } from "../core/util.ts";

function tenancyIdsForTenant(ws: Workspace, a: Actor) {
  return ws.tenancyRows.filter((t) => a.tenantIds.includes(t.tenantId)).map((t) => t.id);
}

function slimCharge(r: Awaited<ReturnType<typeof loadLedger>>[number]) {
  return {
    id: r.id,
    month: r.month,
    amount: r.amount,
    balance: r.balance,
    pending: r.pending,
    status: r.status,
    dueDate: r.dueDate,
    tenantId: r.tenantId,
    tenantName: r.tenantName,
    tenantPhone: r.tenantPhone,
    unitLabel: r.unitLabel,
    propertyName: r.propertyName,
  };
}

export async function chargeForActor(a: Actor, id: number) {
  const ws = await loadWorkspace(a.ownerId);
  const [row] = await loadLedger(ws, {
    tenancyIds: a.role === "tenant" ? tenancyIdsForTenant(ws, a) : undefined,
  }).then((rows) => rows.filter((r) => r.id === id));
  if (!row || !canReadLedger(a, { ownerId: a.ownerId, tenantId: row.tenantId })) return null;
  return row;
}

async function ownedPayment(a: Actor, id: number) {
  const [row] = await db
    .select({ p: payments })
    .from(payments)
    .innerJoin(charges, eq(payments.chargeId, charges.id))
    .innerJoin(tenancies, eq(charges.tenancyId, tenancies.id))
    .innerJoin(units, eq(tenancies.unitId, units.id))
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .where(and(eq(payments.id, id), eq(properties.ownerId, a.ownerId)));
  return row?.p;
}

function registerPaymentDecisions(api: Hono<Env>) {
  for (const action of ["confirm", "reject"] as const) {
    api.post(`/payments/:id/${action}`, roles("owner"), async (c) => {
      const a = actorOf(c);
      const p = await ownedPayment(a, idParam(c.req.param("id")));
      if (!p) return c.json({ error: "Payment not found." }, 404);
      if (p.status !== "pending") return c.json({ error: "This payment was already handled." }, 409);
      if (p.batchId != null) {
        const batch = await ownedBatch(a.ownerId, p.batchId);
        if (!batch) return c.json({ error: "Payment not found." }, 404);
        const r = await settleBatch(batch, action);
        if (r === "handled") return c.json({ error: "This payment was already handled." }, 409);
        if (r === "no_fit")
          return c.json(
            {
              error:
                "Part of this payment no longer fits: some of these months were paid another way since. Mark it not received and record what actually arrived.",
            },
            409,
          );
        if (action === "confirm") await afterPaymentConfirmed(a.ownerId, p.id);
        await logActivity(a.id, action, "payment_batch", batch.id);
        await announce(
          await paymentNotice(a.ownerId, {
            event: action === "confirm" ? "confirmed" : "rejected",
            tenancyId: batch.tenancyId,
            amount: batch.amount,
            months: batch.months,
            ref: `b${batch.id}`,
          }),
        );
        return c.json({
          ok: true,
          batchId: batch.id,
          amount: batch.amount,
          months: batch.months,
        });
      }
      if (!(await settlePendingPayment(p.id, p.chargeId, action))) {
        const live = await lockCharge(db, p.chargeId);
        const [now] = await db.select({ status: payments.status }).from(payments).where(eq(payments.id, p.id));
        if (!live || now?.status !== "pending") return c.json({ error: "This payment was already handled." }, 409);
        const due = live.balance;
        return c.json(
          {
            error:
              due === 0
                ? "This charge is already fully paid. Reject this payment, or void the other payment first."
                : `This is more than the ₹${due.toLocaleString("en-IN")} still due. Reject it and record the right amount instead.`,
          },
          409,
        );
      }
      await syncChargeStatus(p.chargeId);
      if (action === "confirm") await afterPaymentConfirmed(a.ownerId, p.id);
      await logActivity(a.id, action, "payment", p.id);
      await announce(
        await paymentNotice(a.ownerId, {
          event: action === "confirm" ? "confirmed" : "rejected",
          chargeId: p.chargeId,
          amount: p.amount,
          ref: p.id,
        }),
      );
      return c.json({ ok: true });
    });
  }
}

export function registerRentRoutes(api: Hono<Env>) {
  registerPaymentDecisions(api);
  api.get("/dashboard", roles("owner"), async (c) => {
    const a = actorOf(c);
    const ws = await loadWorkspace(a.ownerId);
    await ensureCharges(a.ownerId, ws);
    const ledger = await loadLedger(ws);
    const today = todayIST();
    const cur = monthOf(today);
    const thisMonth = ledger.filter((r) => r.month === cur);
    const active = activeTenancyByUnit(ws);
    const tenantById = new Map(ws.tenantRows.map((t) => [t.id, t]));
    const unitById = new Map(ws.unitRows.map((u) => [u.id, u]));
    const openReqs = await db
      .select({ r: maintenanceRequests, u: units })
      .from(maintenanceRequests)
      .innerJoin(units, eq(maintenanceRequests.unitId, units.id))
      .innerJoin(properties, eq(units.propertyId, properties.id))
      .where(and(eq(properties.ownerId, a.ownerId), or(eq(maintenanceRequests.status, "open"), eq(maintenanceRequests.status, "in_progress"))))
      .orderBy(desc(maintenanceRequests.createdAt));
    const pendingExpenses = ws.props.length
      ? await db
          .select({ id: expenses.id })
          .from(expenses)
          .where(
            and(
              inArray(
                expenses.propertyId,
                ws.props.map((p) => p.id),
              ),
              eq(expenses.approved, false),
            ),
          )
      : [];
    const soon = addDays(today, 60);
    const follow = await followUpsFor(a.ownerId, ledger);
    const round = buildRound(ledger, follow, today);
    return c.json({
      month: cur,
      today,
      due: thisMonth.reduce((s, r) => s + r.amount, 0),
      collected: thisMonth.reduce((s, r) => s + r.paid, 0),
      outstanding: ledger.filter((r) => r.month <= cur).reduce((s, r) => s + r.balance, 0),
      advance: ledger.filter((r) => r.month > cur).reduce((s, r) => s + r.paid, 0),
      occupied: active.size,
      totalUnits: ws.unitRows.length,
      overdue: ledger
        .filter((r) => r.overdue)
        .map((r) => ({
          ...slimCharge(r),
          overdue: r.overdue,
          followUp: follow.get(r.id) ?? null,
        })),
      awaiting: ledger.filter((r) => r.status === "awaiting").map(slimCharge),
      openRequests: openReqs.slice(0, 4).map(({ r, u }) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        priority: r.priority,
        unitLabel: u.label,
      })),
      openRequestCount: openReqs.length,
      pendingExpenseCount: pendingExpenses.length,
      leasesEnding: [...active.values()]
        .filter((t) => !t.moveOutDate && !!t.endDate && t.endDate <= soon)
        .sort((x, y) => (x.endDate ?? "").localeCompare(y.endDate ?? ""))
        .map((t) => ({
          tenancyId: t.id,
          tenantId: t.tenantId,
          tenantName: tenantById.get(t.tenantId)?.fullName ?? "",
          unitLabel: unitById.get(t.unitId)?.label ?? "",
          endDate: t.endDate as string,
          holdover: isHoldover(t, today),
        })),
      hasProperties: ws.props.length > 0,
      round: {
        count: round.queue.length,
        tenants: new Set(round.queue.map((r) => r.tenantId)).size,
        amount: round.queue.reduce((s, r) => s + r.balance, 0),
        broken: round.queue.filter((r) => r.reason === "broken").length,
        promisedToday: round.queue.filter((r) => r.reason === "promise_today").length,
        onHold: round.later.length,
      },
    });
  });

  api.get("/ledger", roles("owner"), async (c) => {
    const a = actorOf(c);
    const ws = await loadWorkspace(a.ownerId);
    await ensureCharges(a.ownerId, ws);
    const month = /^\d{4}-\d{2}$/.test(c.req.query("month") ?? "") ? c.req.query("month") : undefined;
    const everything = await loadLedger(ws);
    let rows = month ? everything.filter((r) => r.month === month) : everything;
    const pid = idParam(c.req.query("propertyId"));
    if (pid) rows = rows.filter((r) => r.propertyId === pid);
    const months = [...new Set(everything.map((r) => r.month))].sort().reverse();
    const follow = await followUpsFor(a.ownerId, rows);
    const withFollow = rows.map((r) => ({
      ...r,
      followUp: follow.get(r.id) ?? null,
    }));
    return c.json({
      rows: withFollow,
      months,
      properties: ws.props.map((p) => ({ id: p.id, name: p.name })),
    });
  });

  api.get("/charges/:id", roles("owner", "tenant"), async (c) => {
    const a = actorOf(c);
    const row = await chargeForActor(a, idParam(c.req.param("id")));
    if (!row) return c.json({ error: "Charge not found." }, 404);
    const owner = await ownerProfile(a.ownerId);
    const followUp = a.role === "owner" ? ((await followUpsFor(a.ownerId, [row])).get(row.id) ?? null) : undefined;
    return c.json({
      charge: followUp !== undefined ? { ...row, followUp } : row,
      payee: { name: owner?.fullName ?? "", upiId: owner?.upiId ?? "" },
    });
  });

  api.post("/charges/:id/payments", roles("owner", "tenant"), async (c) => {
    const a = actorOf(c);
    const row = await chargeForActor(a, idParam(c.req.param("id")));
    if (!row) return c.json({ error: "Charge not found." }, 404);
    const b = await body(c);
    const live = await lockCharge(db, row.id);
    if (!live) return c.json({ error: "Charge not found." }, 404);
    if (live.balance <= 0) return c.json({ error: "This charge is already fully paid." }, 409);
    if (a.role === "tenant") {
      if (live.pending > 0)
        return c.json(
          {
            error: "You've already told the owner about a payment. It's awaiting confirmation.",
          },
          409,
        );
      const given = b.amount !== undefined && b.amount !== null && b.amount !== "";
      const parsed = cleanInt(b.amount, 1);
      if (given && parsed === null) return c.json({ error: "Enter a valid amount." }, 400);
      const amount = parsed ?? live.balance;
      const utr = normalizeUtr(b.utr);
      if (!utr.ok) return c.json({ error: utr.error }, 400);
      const id = await insertPaymentIfDue(
        {
          chargeId: row.id,
          amount: Math.min(amount, live.balance),
          method: "upi",
          utr: utr.value,
          status: "pending",
          recordedBy: a.id,
          paidOn: todayIST(),
          note: cleanStr(b.note, 200),
        },
        { noPending: true },
      );
      if (id === null)
        return c.json(
          {
            error: "This charge changed a moment ago. Pull to refresh and try again.",
          },
          409,
        );
      await attachProofFromBody(a, id, b);
      await syncChargeStatus(row.id);
      await logActivity(a.id, "mark_paid", "charge", row.id);
      await announce(
        await paymentNotice(a.ownerId, {
          event: "claim",
          chargeId: row.id,
          amount: Math.min(amount, live.balance),
          ref: id,
        }),
      );
      return c.json({ ok: true, paymentId: id });
    }
    const amount = cleanInt(b.amount, 1);
    if (!amount) return c.json({ error: "Enter the amount received." }, 400);
    if (amount > live.balance)
      return c.json(
        {
          error: `That's more than the ₹${live.balance.toLocaleString("en-IN")} still due.`,
        },
        400,
      );
    const method = oneOf(b.method, ["cash", "bank", "upi"] as const);
    if (!method) return c.json({ error: "Choose how it was paid." }, 400);
    const paidOn = optionalDate(b.paidOn, todayIST());
    if (!paidOn) return c.json({ error: "Enter a valid date." }, 400);
    const tenancyStart = (await loadWorkspace(a.ownerId)).tenancyRows.find((t) => t.id === row.tenancyId)?.startDate ?? null;
    const dateProblem = paymentDateProblem(paidOn, tenancyStart, todayIST());
    if (dateProblem) return c.json({ error: dateProblem }, 400);
    const utr = normalizeUtr(b.utr);
    if (!utr.ok) return c.json({ error: utr.error }, 400);
    if (utr.value && b.confirmDuplicate !== true) {
      const used = await earlierUtrUse(a.ownerId, utr.value);
      if (used) return c.json({ error: UTR_USED, code: "duplicate_utr", paidOn: used.paidOn }, 409);
    }
    const paymentId = await insertPaymentIfDue({
      chargeId: row.id,
      amount,
      method,
      utr: utr.value,
      status: "confirmed",
      recordedBy: a.id,
      paidOn,
      note: cleanStr(b.note, 200),
    });
    if (paymentId === null) {
      const now = await lockCharge(db, row.id);
      return c.json(
        {
          error: !now || now.balance <= 0 ? "This charge is already fully paid." : `That's more than the ₹${now.balance.toLocaleString("en-IN")} still due.`,
        },
        409,
      );
    }
    await attachProofFromBody(a, paymentId, b);
    await syncChargeStatus(row.id);
    await afterPaymentConfirmed(a.ownerId, paymentId);
    await logActivity(a.id, "record_payment", "charge", row.id);
    return c.json({ ok: true, paymentId });
  });

  api.post("/payments/:id/void", roles("owner"), async (c) => {
    const a = actorOf(c);
    const p = await ownedPayment(a, idParam(c.req.param("id")));
    if (!p) return c.json({ error: "Payment not found." }, 404);
    if (p.status !== "confirmed") return c.json({ error: "Only confirmed payments can be voided." }, 409);
    const b = await body(c);
    const reason = cleanStr(b.reason, 200);
    if (!reason) return c.json({ error: "Say why this payment is being voided." }, 400);
    if (p.batchId != null) {
      const batch = await ownedBatch(a.ownerId, p.batchId);
      if (!batch || !(await voidBatch(batch, reason, a.id))) return c.json({ error: "This payment was already handled." }, 409);
      await logActivity(a.id, "void", "payment_batch", batch.id);
      return c.json({ ok: true, batchId: batch.id, months: batch.months });
    }
    const done = await db
      .update(payments)
      .set({
        status: "void",
        voidReason: reason,
        voidedBy: a.id,
        voidedAt: new Date(),
      })
      .where(and(eq(payments.id, p.id), eq(payments.status, "confirmed")))
      .returning({ id: payments.id });
    if (!done.length) return c.json({ error: "This payment was already handled." }, 409);
    await syncChargeStatus(p.chargeId);
    await logActivity(a.id, "void", "payment", p.id);
    return c.json({ ok: true });
  });

  api.delete("/payments/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const p = await ownedPayment(a, idParam(c.req.param("id")));
    if (!p) return c.json({ error: "Payment not found." }, 404);
    if (p.status === "confirmed" || p.status === "void") {
      return c.json(
        {
          error: "Confirmed payments can't be deleted. Void it instead, so the receipt stays on record.",
          code: "void",
        },
        409,
      );
    }
    if (p.status === "pending") return c.json({ error: "Confirm or reject this payment first." }, 409);
    if (p.batchId != null) {
      const batch = await ownedBatch(a.ownerId, p.batchId);
      if (!batch || !(await deleteRejectedBatch(batch))) return c.json({ error: "This payment was already handled." }, 409);
      await logActivity(a.id, "delete", "payment_batch", batch.id);
      return c.json({ ok: true });
    }
    await db.delete(payments).where(and(eq(payments.id, p.id), eq(payments.status, "rejected")));
    await syncChargeStatus(p.chargeId);
    await logActivity(a.id, "delete", "payment", p.id);
    return c.json({ ok: true });
  });

  api.get("/tenant/home", roles("tenant"), async (c) => {
    const a = actorOf(c);
    const ws = await loadWorkspace(a.ownerId);
    await ensureCharges(a.ownerId, ws);
    const mine = ws.tenancyRows.filter((t) => a.tenantIds.includes(t.tenantId));
    const tn = mine.find((t) => t.status === "active") ?? mine[0];
    const ledger = await loadLedger(ws, { tenancyIds: mine.map((t) => t.id) });
    const owner = await ownerProfile(a.ownerId);
    const u = tn ? ws.unitRows.find((x) => x.id === tn.unitId) : undefined;
    const p = u ? ws.props.find((x) => x.id === u.propertyId) : undefined;
    const t = ws.tenantRows.find((x) => a.tenantIds.includes(x.id));
    return c.json({
      tenant: t
        ? {
            id: t.id,
            fullName: t.fullName,
            phone: t.phone,
            email: t.email,
            emergencyContact: t.emergencyContact,
            moveInDate: t.moveInDate,
          }
        : null,
      tenancy: tn
        ? {
            id: tn.id,
            rent: tn.rent,
            dueDay: tn.dueDay,
            deposit: tn.deposit,
            startDate: tn.startDate,
            endDate: tn.endDate,
            status: tn.status,
          }
        : null,
      unit: u ? { id: u.id, label: u.label, type: u.type } : null,
      property: p ? { name: p.name, address: p.address } : null,
      payee: {
        name: owner?.fullName ?? "",
        upiId: owner?.upiId ?? "",
        phone: owner?.phone ?? "",
      },
      outstanding: ledger.filter((r) => r.balance > 0 && r.month <= monthOf(todayIST())).sort((x, y) => x.month.localeCompare(y.month)),
      advance: ledger.filter((r) => r.month > monthOf(todayIST()) && (r.paid > 0 || r.pending > 0)).sort((x, y) => x.month.localeCompare(y.month)),
      ledger,
      today: todayIST(),
    });
  });
}
