import type { Hono } from "hono";
import { and, desc, eq } from "drizzle-orm";
import { db, unitReceipts } from "../db/index.ts";
import { actorOf, roles, type Env } from "../core/auth.ts";
import { body, rateLimit } from "../core/http.ts";
import { cleanInt, cleanStr, idParam, oneOf, optionalDate, todayIST } from "../core/util.ts";
import { activeTenancyByUnit, earlierUtrUse, ensureCharges, loadLedger, loadWorkspace, logActivity, type Workspace } from "../domain/data.ts";
import { normalizeUtr, UTR_USED } from "../../shared/validate.ts";
import { parsePayRef, payRef, PURPOSE_LABEL, type PayRef } from "../../shared/payRef.ts";
import { parseStatement } from "../../shared/statement.ts";
import { logError } from "../core/log.ts";

export const RECEIPT_PURPOSES = ["deposit", "maintenance", "other"] as const;
export type ReceiptPurpose = (typeof RECEIPT_PURPOSES)[number];
const REF_KIND = { deposit: "D", maintenance: "M", other: "X" } as const;
export const purposeOfRef = (kind: PayRef["kind"]): ReceiptPurpose | null =>
  kind === "D" ? "deposit" : kind === "M" ? "maintenance" : kind === "X" ? "other" : null;

const MAX_STATEMENT_CHARS = 600_000;

function receiptView(r: typeof unitReceipts.$inferSelect) {
  return {
    id: r.id,
    unitId: r.unitId,
    tenancyId: r.tenancyId,
    purpose: r.purpose,
    amount: r.amount,
    method: r.method,
    utr: r.utr,
    ref: r.ref,
    paidOn: r.paidOn,
    note: r.note,
    status: r.status,
    voidReason: r.voidReason,
    voidedAt: r.voidedAt ? r.voidedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  };
}

async function depositSummary(ws: Workspace, unitId: number, rows: (typeof unitReceipts.$inferSelect)[]) {
  const tn = activeTenancyByUnit(ws).get(unitId);
  if (!tn) return null;
  const received = rows.filter((r) => r.purpose === "deposit" && r.status === "confirmed" && r.tenancyId === tn.id).reduce((s, r) => s + r.amount, 0);
  return { tenancyId: tn.id, agreed: tn.deposit, received, left: Math.max(0, tn.deposit - received) };
}

type MatchTarget =
  | { type: "charge"; chargeId: number; tenancyId: number; month: string; due: number; tenantName: string; unitLabel: string; propertyName: string }
  | { type: "tenancy"; tenancyId: number; due: number; tenantName: string; unitLabel: string; propertyName: string; months: number }
  | { type: "unit"; unitId: number; purpose: ReceiptPurpose; unitLabel: string; propertyName: string; tenantName: string };

export function registerUnitReceiptRoutes(api: Hono<Env>) {
  api.get("/units/:id/receipts", roles("owner"), async (c) => {
    const a = actorOf(c);
    const ws = await loadWorkspace(a.ownerId);
    const unit = ws.unitRows.find((u) => u.id === idParam(c.req.param("id")));
    if (!unit) return c.json({ error: "Unit not found." }, 404);
    const rows = await db
      .select()
      .from(unitReceipts)
      .where(and(eq(unitReceipts.ownerId, a.ownerId), eq(unitReceipts.unitId, unit.id)))
      .orderBy(desc(unitReceipts.paidOn), desc(unitReceipts.id))
      .limit(200);
    return c.json({
      receipts: rows.map(receiptView),
      deposit: await depositSummary(ws, unit.id, rows),
      refs: { deposit: payRef("D", unit.id), maintenance: payRef("M", unit.id), other: payRef("X", unit.id) },
    });
  });

  api.post("/units/:id/receipts", roles("owner"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const ws = await loadWorkspace(a.ownerId);
    const unit = ws.unitRows.find((u) => u.id === idParam(c.req.param("id")));
    if (!unit) return c.json({ error: "Unit not found." }, 404);
    const purpose = oneOf(b.purpose, RECEIPT_PURPOSES);
    if (!purpose) return c.json({ error: "Choose what the payment was for." }, 400);
    const amount = cleanInt(b.amount, 1);
    if (!amount) return c.json({ error: "Enter the amount received." }, 400);
    const method = oneOf(b.method, ["cash", "bank", "upi", "cheque"] as const);
    if (!method) return c.json({ error: "Choose how it was paid." }, 400);
    const paidOn = optionalDate(b.paidOn, todayIST());
    if (!paidOn) return c.json({ error: "Enter a valid date." }, 400);
    if (paidOn > todayIST()) return c.json({ error: "The payment date can't be in the future." }, 400);
    const utr = normalizeUtr(b.utr);
    if (!utr.ok) return c.json({ error: utr.error }, 400);
    if (utr.value && b.confirmDuplicate !== true) {
      const used = await earlierUtrUse(a.ownerId, utr.value);
      if (used) return c.json({ error: UTR_USED, code: "duplicate_utr", paidOn: used.paidOn }, 409);
    }
    const given = typeof b.ref === "string" ? parsePayRef(b.ref) : null;
    const ref = given && given.kind === REF_KIND[purpose] && given.id === unit.id ? given.code : payRef(REF_KIND[purpose], unit.id);
    const tn = activeTenancyByUnit(ws).get(unit.id);
    const [row] = await db
      .insert(unitReceipts)
      .values({
        ownerId: a.ownerId,
        unitId: unit.id,
        tenancyId: tn?.id ?? null,
        purpose,
        amount,
        method,
        utr: utr.value,
        ref,
        paidOn,
        note: cleanStr(b.note, 200),
        status: "confirmed",
        recordedBy: a.id,
      })
      .returning();
    await logActivity(a.id, "record_unit_receipt", "unit_receipt", row.id);
    return c.json({ ok: true, receipt: receiptView(row) });
  });

  api.post("/unit-receipts/:id/void", roles("owner"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const reason = cleanStr(b.reason, 200);
    if (!reason) return c.json({ error: "Say why this payment is being voided." }, 400);
    const [row] = await db
      .update(unitReceipts)
      .set({ status: "void", voidReason: reason, voidedBy: a.id, voidedAt: new Date() })
      .where(and(eq(unitReceipts.id, idParam(c.req.param("id"))), eq(unitReceipts.ownerId, a.ownerId), eq(unitReceipts.status, "confirmed")))
      .returning();
    if (!row) return c.json({ error: "Payment not found, or already voided." }, 404);
    await logActivity(a.id, "void_unit_receipt", "unit_receipt", row.id);
    return c.json({ ok: true, receipt: receiptView(row) });
  });

  api.post("/payments/match-statement", roles("owner"), async (c) => {
    const a = actorOf(c);
    try {
      if (!(await rateLimit(`statement:${a.id}`, 60, 60 * 60_000))) return c.json({ error: "Too many statements at once. Try again in a while." }, 429);
    } catch (e) {
      logError("statement rate limit unavailable", e);
    }
    const b = await body(c);
    const text = typeof b.text === "string" ? b.text : "";
    if (!text.trim()) return c.json({ error: "Paste the statement, or choose a CSV file." }, 400);
    if (text.length > MAX_STATEMENT_CHARS) return c.json({ error: "That statement is too long. Export a shorter date range." }, 413);

    const parsed = parseStatement(text);
    const ws = await loadWorkspace(a.ownerId);
    await ensureCharges(a.ownerId, ws);
    const ledger = await loadLedger(ws);
    const unitById = new Map(ws.unitRows.map((u) => [u.id, u]));
    const propById = new Map(ws.props.map((p) => [p.id, p]));
    const tenantById = new Map(ws.tenantRows.map((t) => [t.id, t]));
    const active = activeTenancyByUnit(ws);
    const place = (unitId: number) => {
      const u = unitById.get(unitId);
      return { unitLabel: u?.label ?? "", propertyName: (u && propById.get(u.propertyId)?.name) || "" };
    };
    const tenantOf = (tenancyId: number) => {
      const tn = ws.tenancyRows.find((t) => t.id === tenancyId);
      return (tn && tenantById.get(tn.tenantId)?.fullName) || "";
    };

    function targetOf(ref: PayRef | null): MatchTarget | null {
      if (!ref) return null;
      if (ref.kind === "R") {
        const row = ledger.find((r) => r.id === ref.id);
        if (!row) return null;
        return {
          type: "charge",
          chargeId: row.id,
          tenancyId: row.tenancyId,
          month: row.month,
          due: Math.max(0, row.balance - row.pending),
          tenantName: row.tenantName,
          unitLabel: row.unitLabel,
          propertyName: row.propertyName,
        };
      }
      if (ref.kind === "T") {
        const tn = ws.tenancyRows.find((t) => t.id === ref.id);
        if (!tn) return null;
        const open = ledger.filter((r) => r.tenancyId === tn.id && r.balance - r.pending > 0);
        return {
          type: "tenancy",
          tenancyId: tn.id,
          due: open.reduce((s, r) => s + r.balance - r.pending, 0),
          months: open.length,
          tenantName: tenantOf(tn.id),
          ...place(tn.unitId),
        };
      }
      const purpose = purposeOfRef(ref.kind);
      if (!purpose || !unitById.has(ref.id)) return null;
      const tn = active.get(ref.id);
      return { type: "unit", unitId: ref.id, purpose, tenantName: tn ? tenantOf(tn.id) : "", ...place(ref.id) };
    }

    const utrs = [...new Set(parsed.lines.map((l) => l.utr).filter(Boolean))].slice(0, 400);
    const used = new Map<string, string>();
    for (const u of utrs) {
      const hit = await earlierUtrUse(a.ownerId, u);
      if (hit) used.set(u, hit.paidOn);
    }

    const lines = parsed.lines.slice(0, 1000).map((l) => {
      const target = targetOf(l.ref);
      return {
        row: l.row,
        date: l.date,
        amount: l.amount,
        text: l.text,
        utr: l.utr,
        method: l.method,
        ref: l.ref?.code ?? "",
        purpose: l.ref ? PURPOSE_LABEL[l.ref.kind] : "",
        target,
        recordedOn: l.utr ? (used.get(l.utr) ?? null) : null,
        unknownRef: !!l.ref && !target,
      };
    });
    return c.json({ columns: parsed.columns, lines });
  });
}
