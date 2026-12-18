import { and, eq, inArray, sql } from "drizzle-orm";
import { charges, db, paymentProofs, payments, syncStamps, tenancies, units, properties } from "../db/index.ts";
import { aiConfigured, defaultModel, partialReader, runVision } from "../core/ai.ts";
import { env, todayIST } from "../core/util.ts";
import { signKeys } from "../core/http.ts";
import { cleanLine, UTR_SQL_KEY } from "../../shared/validate.ts";
import { findPayRef, PURPOSE_LABEL } from "../../shared/payRef.ts";
import type { LedgerRow, Workspace } from "./data.ts";

export const proofAiEnabled = () => aiConfigured() && env("PROOF_AI") !== "off";
const MODEL = () => env("PROOF_AI_MODEL") ?? env("AI_MODEL") ?? env("METER_AI_MODEL") ?? defaultModel();

export interface ProofGuess {
  amount: number | null;
  paidOn: string | null;
  payerName: string;
  payerUpi: string;
  payerPhone: string;
  payeeName: string;
  payeeUpi: string;
  utr: string;
  app: string;
  method: "upi" | "bank" | "cash" | null;
  status: "success" | "pending" | "failed" | "unknown";
  chatContact: string;
  remark: string;
  confidence: number;
  note: string;
}

const EMPTY: ProofGuess = {
  amount: null,
  paidOn: null,
  payerName: "",
  payerUpi: "",
  payerPhone: "",
  payeeName: "",
  payeeUpi: "",
  utr: "",
  app: "",
  method: null,
  status: "unknown",
  chatContact: "",
  remark: "",
  confidence: 0,
  note: "",
};

const str = (v: unknown, max = 80) => cleanLine(v, max);

export function cleanProofDate(v: unknown): string | null {
  const s = str(v, 40);
  if (!s) return null;
  let y = 0,
    m = 0,
    d = 0;
  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  let r: RegExpMatchArray | null;
  if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) [y, m, d] = [+r[1], +r[2], +r[3]];
  else if ((r = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/))) [d, m, y] = [+r[1], +r[2], +r[3]];
  else if ((r = s.match(/^(\d{1,2})\s*([A-Za-z]{3})[a-z]*,?\s*(\d{2,4})/))) [d, m, y] = [+r[1], months.indexOf(r[2].toLowerCase()) + 1, +r[3]];
  else if ((r = s.match(/^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s*(\d{2,4})/))) [m, d, y] = [months.indexOf(r[1].toLowerCase()) + 1, +r[2], +r[3]];
  else return null;
  if (y < 100) y += 2000;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y >= 2000)) return null;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) return null;
  return iso > todayIST() ? null : iso;
}

export function parseProof(raw: unknown): ProofGuess {
  let j: Record<string, unknown> | null = null;
  if (raw && typeof raw === "object") j = raw as Record<string, unknown>;
  else if (typeof raw === "string") {
    const m = raw.match(/\{[\s\S]*\}/);
    try {
      j = m ? (JSON.parse(m[0]) as Record<string, unknown>) : null;
    } catch {
      j = null;
    }
  }
  if (!j)
    return {
      ...EMPTY,
      note: "Couldn't read this picture. Fill in the details yourself.",
    };
  const amt = typeof j.amount === "string" ? Number(j.amount.replace(/[₹,\s]|rs\.?|inr/gi, "")) : j.amount;
  const amount = typeof amt === "number" && Number.isFinite(amt) && amt > 0 && amt < 1e8 ? Math.round(amt) : null;
  const utr = str(j.utr, 40).replace(/[^A-Za-z0-9]/g, "");
  const phone = str(j.payerPhone, 20).replace(/\D/g, "").slice(-10);
  const statusRaw = str(j.status).toLowerCase();
  const status: ProofGuess["status"] = /fail|declin|revers/.test(statusRaw)
    ? "failed"
    : /pend|process/.test(statusRaw)
      ? "pending"
      : /succ|paid|complet|sent|receiv|credit|debit/.test(statusRaw)
        ? "success"
        : "unknown";
  const methodRaw = str(j.method).toLowerCase();
  const method: ProofGuess["method"] = /upi/.test(methodRaw)
    ? "upi"
    : /bank|neft|imps|rtgs|transfer/.test(methodRaw)
      ? "bank"
      : /cash/.test(methodRaw)
        ? "cash"
        : utr || str(j.payerUpi) || str(j.payeeUpi)
          ? "upi"
          : null;
  const conf = typeof j.confidence === "number" ? Math.min(1, Math.max(0, j.confidence)) : 0;
  return {
    amount,
    paidOn: cleanProofDate(j.paidOn),
    payerName: str(j.payerName),
    payerUpi: str(j.payerUpi, 60).toLowerCase(),
    payerPhone: phone.length === 10 ? phone : "",
    payeeName: str(j.payeeName),
    payeeUpi: str(j.payeeUpi, 60).toLowerCase(),
    utr: utr.length >= 6 ? utr : "",
    app: str(j.app, 30),
    method,
    status,
    chatContact: str(j.chatContact),
    remark: str(j.remark),
    confidence: amount === null ? Math.min(conf, 0.3) : conf,
    note: str(j.note, 120),
  };
}

export async function readPaymentProof(bytes: ArrayBuffer, mimeType: string, onPartial?: (partial: Partial<ProofGuess>) => void): Promise<ProofGuess> {
  const prompt = [
    "This picture shows proof of a rent payment in India: a UPI app success screen (Google Pay, PhonePe, Paytm, BHIM,",
    "a bank app), a bank SMS or statement, a cash receipt, or a WhatsApp chat screenshot containing one of these.",
    "Extract: amount (rupees, number only), paidOn (date of the payment as YYYY-MM-DD), payerName and payerUpi and",
    "payerPhone (the person who paid / sent money / 'From'), payeeName and payeeUpi (who received it / 'To' / 'Paid to'),",
    "utr (the UPI transaction id, UTR, UPI Ref No., bank reference or transaction ID, digits and letters only),",
    "app (Google Pay, PhonePe, Paytm, BHIM, bank name, SMS, cash receipt…), method (upi, bank or cash),",
    "status (success, pending or failed as shown), and chatContact: if this is a WhatsApp screenshot, the contact name",
    "or phone number shown in the chat header at the top, else an empty string.",
    "remark: the payment note, message, remarks or description text exactly as shown (for example 'Rent Dec 2026 G-1 Ref R26JE'), else an empty string.",
    "Use empty strings or null for anything you can't see. Never guess digits.",
    "confidence is your probability (0 to 1) that amount and utr are exactly right. note is a short remark (max 80 chars).",
    "Reply with JSON only.",
  ].join(" ");
  const s = { type: "string" };
  const reply = await runVision({
    model: MODEL(),
    prompt,
    bytes,
    mimeType,
    maxTokens: 300,
    onText: onPartial ? partialReader<ProofGuess>(onPartial, parseProof, ["amount", "paidOn", "payerName", "utr", "app"]) : undefined,
    schema: {
      type: "object",
      properties: {
        amount: { type: ["number", "null"] },
        paidOn: s,
        payerName: s,
        payerUpi: s,
        payerPhone: s,
        payeeName: s,
        payeeUpi: s,
        utr: s,
        app: s,
        method: s,
        status: s,
        chatContact: s,
        remark: s,
        confidence: { type: "number" },
        note: s,
      },
      required: ["amount", "paidOn", "payerName", "utr", "status", "confidence", "note"],
    },
  });
  return parseProof(reply);
}

interface TenancyMatch {
  tenancyId: number;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
  propertyName: string;
  chargeId: number | null;
  month: string | null;
  due: number;
  score: number;
  reasons: string[];
}

const digits = (s: string) => s.replace(/\D/g, "").slice(-10);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-zऀ-ॿ\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1 && !["mr", "mrs", "ms", "shri", "smt", "dr", "the"].includes(w));

function nameScore(tenantName: string, text: string): number {
  const tw = words(tenantName);
  const xw = new Set(words(text));
  if (!tw.length || !xw.size) return 0;
  let hit = 0;
  tw.forEach((w, i) => {
    const weight = i === 0 ? 2 : 1;
    if (xw.has(w)) hit += weight;
    else if (w.length >= 4 && [...xw].some((x) => x.length >= 4 && (x.startsWith(w) || w.startsWith(x)))) hit += weight * 0.6;
  });
  return Math.min(1, hit / (tw.length + 1));
}

function refTarget(ws: Workspace, ledger: LedgerRow[], g: ProofGuess): { tenancyId: number; chargeId: number | null; label: string } | null {
  const ref = findPayRef(g.remark);
  if (!ref) return null;
  const label = `Payment reference ${ref.code}`;
  if (ref.kind === "R") {
    const row = ledger.find((r) => r.id === ref.id);
    return row ? { tenancyId: row.tenancyId, chargeId: row.balance > 0 ? row.id : null, label } : null;
  }
  if (ref.kind === "T") return ws.tenancyRows.some((t) => t.id === ref.id) ? { tenancyId: ref.id, chargeId: null, label } : null;
  const tn = ws.tenancyRows.find((t) => t.unitId === ref.id && t.status === "active");
  return tn ? { tenancyId: tn.id, chargeId: null, label: `${PURPOSE_LABEL[ref.kind]} reference ${ref.code}` } : null;
}

export function matchTenancies(ws: Workspace, ledger: LedgerRow[], g: ProofGuess): TenancyMatch[] {
  const byRef = refTarget(ws, ledger, g);
  const phones = [g.payerPhone, digits(g.payerUpi.split("@")[0] ?? ""), digits(g.chatContact)].filter((p) => p.length === 10);
  const names = [g.payerName, g.chatContact, g.payerUpi.split("@")[0]?.replace(/[._\d]/g, " ") ?? ""].filter(Boolean).join(" ");
  const unitById = new Map(ws.unitRows.map((u) => [u.id, u]));
  const propById = new Map(ws.props.map((p) => [p.id, p]));
  const tenantById = new Map(ws.tenantRows.map((t) => [t.id, t]));
  const out: TenancyMatch[] = [];
  for (const tn of ws.tenancyRows) {
    if (tn.status !== "active") continue;
    const t = tenantById.get(tn.tenantId);
    const u = unitById.get(tn.unitId);
    if (!t || !u) continue;
    const open = ledger.filter((r) => r.tenancyId === tn.id && r.balance > 0).sort((a, b) => a.month.localeCompare(b.month));
    const due = open.reduce((s, r) => s + r.balance, 0);
    const reasons: string[] = [];
    let score = 0;
    const refHit = byRef?.tenancyId === tn.id;
    if (byRef && refHit) {
      score += 90;
      reasons.push(byRef.label);
    }
    const tp = digits(t.phone ?? "");
    if (tp.length === 10 && phones.includes(tp)) {
      score += 70;
      reasons.push(phones[0] === tp && g.payerPhone ? "Payer's phone number" : "Phone number matches");
    }
    const ns = nameScore(t.fullName, names);
    if (ns > 0.3) {
      score += Math.round(ns * 45);
      reasons.push(g.chatContact && nameScore(t.fullName, g.chatContact) > 0.3 ? "WhatsApp chat name" : "Payer name");
    }
    if (g.amount) {
      if (open.some((r) => r.balance === g.amount) || due === g.amount) {
        score += 20;
        reasons.push("Amount matches what's due");
      } else if (Math.abs(tn.rent - g.amount) <= Math.max(50, tn.rent * 0.01)) {
        score += 12;
        reasons.push("Amount matches the rent");
      }
    }
    if (due > 0) score += 3;
    out.push({
      tenancyId: tn.id,
      tenantId: tn.tenantId,
      tenantName: t.fullName,
      tenantPhone: t.phone ?? "",
      unitLabel: u.label,
      propertyName: propById.get(u.propertyId)?.name ?? "",
      chargeId: (refHit && byRef?.chargeId) || (open[0]?.id ?? null),
      month: (refHit && byRef?.chargeId ? open.find((r) => r.id === byRef.chargeId)?.month : null) ?? open[0]?.month ?? null,
      due,
      score: Math.min(100, score),
      reasons,
    });
  }
  return out.sort((a, b) => b.score - a.score || b.due - a.due);
}

export async function proofWarnings(
  ownerId: string,
  g: ProofGuess,
  owner: { upiId?: string | null; fullName?: string | null } | null,
  best: TenancyMatch | null,
): Promise<string[]> {
  const w: string[] = [];
  if (g.status === "failed") w.push("The picture says this payment failed.");
  if (g.status === "pending") w.push("The picture says this payment is still processing.");
  if (g.utr) {
    const [dup] = await db
      .select({
        id: payments.id,
        amount: payments.amount,
        paidOn: payments.paidOn,
      })
      .from(payments)
      .innerJoin(charges, eq(payments.chargeId, charges.id))
      .innerJoin(tenancies, eq(charges.tenancyId, tenancies.id))
      .innerJoin(units, eq(tenancies.unitId, units.id))
      .innerJoin(properties, eq(units.propertyId, properties.id))
      .where(
        and(
          eq(properties.ownerId, ownerId),
          sql`${sql.raw(UTR_SQL_KEY(`"payments"."utr"`))} = ${g.utr.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}`,
          inArray(payments.status, ["pending", "confirmed"]),
        ),
      )
      .limit(1);
    if (dup) w.push(`This UTR was already used for a payment on ${dup.paidOn}. It may be a duplicate.`);
  }
  const upi = (owner?.upiId ?? "").toLowerCase();
  if (upi && g.payeeUpi && g.payeeUpi.includes("@") && g.payeeUpi !== upi) w.push(`Paid to ${g.payeeUpi}, not your UPI ID ${upi}.`);
  if (best && g.amount && best.due > 0 && g.amount > best.due)
    w.push(`₹${g.amount.toLocaleString("en-IN")} is more than the ₹${best.due.toLocaleString("en-IN")} due now.`);
  if (g.paidOn && g.paidOn < new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10)) w.push("This payment is more than 45 days old.");
  return w;
}

export async function attachProof(ownerId: string, paymentId: number, photoKey: string, uploadedBy: string, details: Record<string, unknown> = {}) {
  await db.insert(paymentProofs).values({ ownerId, paymentId, photoKey, uploadedBy, details }).onConflictDoUpdate({
    target: paymentProofs.paymentId,
    set: { photoKey, uploadedBy, details },
  });
}

export async function proofUrls(paymentIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!paymentIds.length) return out;
  const rows = await db
    .select({ paymentId: paymentProofs.paymentId, key: paymentProofs.photoKey })
    .from(paymentProofs)
    .where(inArray(paymentProofs.paymentId, paymentIds));
  if (!rows.length) return out;
  const urls = await signKeys(rows.map((r) => r.key));
  rows.forEach((r, i) => out.set(r.paymentId, urls[i]));
  return out;
}

export function cleanDetails(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object") return {};
  const g = parseProof(v);
  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(g)) if (val !== "" && val !== null && k !== "note") out[k] = val;
  return out;
}

export async function bumpSync(ownerId: string) {
  try {
    await db
      .insert(syncStamps)
      .values({ ownerId, version: 1, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: syncStamps.ownerId,
        set: { version: sql`${syncStamps.version} + 1`, updatedAt: new Date() },
      });
  } catch (e) {
    console.error("sync bump failed", e);
  }
}

export async function syncVersion(ownerId: string): Promise<number> {
  const [r] = await db.select({ v: syncStamps.version }).from(syncStamps).where(eq(syncStamps.ownerId, ownerId));
  return r?.v ?? 0;
}
