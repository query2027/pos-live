import { firstName, monthLabel, monthName, rupees } from "./format.ts";
import { normalizeUpiId, phoneE164, upiForLink } from "../../shared/validate.ts";
import { noteWithRef } from "../../shared/payRef.ts";

export function upiLink(p: { upiId: string; name: string; amount?: number; note?: string; ref?: string }) {
  const q = new URLSearchParams({
    pa: upiForLink(p.upiId),
    pn: (p.name || "Owner").trim().slice(0, 50),
  });
  if (p.amount && p.amount > 0) q.set("am", String(Math.round(p.amount)));
  const note = noteWithRef(p.note ?? "", p.ref ?? "");
  if (note) q.set("tn", note.slice(0, 50));
  q.set("cu", "INR");
  return `upi://pay?${q.toString().replace(/\+/g, "%20")}`;
}

export const rentUpiNote = (month: string, unitLabel: string) => `Rent ${monthLabel(month, false, "en")} ${unitLabel}`.trim();

export function upiRequestText(
  c: { tenantName: string; month: string; amount: number; unitLabel: string; ref?: string },
  payee: { name: string; upiId: string },
  payUrl = "",
) {
  const first = firstName(c.tenantName) || "there";
  const link = upiLink({
    upiId: payee.upiId,
    name: payee.name,
    amount: c.amount,
    note: rentUpiNote(c.month, c.unitLabel),
    ref: c.ref,
  });
  return [
    `Hi ${first}, here is the UPI request for rent for ${c.unitLabel ? `${c.unitLabel}, ` : ""}${monthLabel(c.month, true, "en")}: ${rupees(c.amount)}.`,
    `UPI ID: ${upiForLink(payee.upiId)}`,
    ...(c.ref ? [`Payment reference: ${c.ref} (add it to the remarks if you pay by bank transfer)`] : []),
    `Pay: ${payUrl || link}`,
    `Or scan the QR code with GPay, PhonePe, Paytm or BHIM. Then tap "I have paid" in the pOS app. Thank you! – ${payee.name || "Owner"}`,
  ].join("\n");
}

export const validUpiId = (id: string) => {
  const r = normalizeUpiId(id);
  return r.ok && r.value !== "";
};

function waPhone(phone: string) {
  const e = phoneE164(phone);
  return e ? e.slice(1) : (phone || "").replace(/\D/g, "");
}
const dueLabel = (dueDate: string) =>
  new Date(dueDate).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
export function whatsappLink(phone: string, text: string) {
  const p = waPhone(phone);
  return `https://wa.me/${p}?text=${encodeURIComponent(text)}`;
}
export function reminderText(
  c: {
    tenantName: string;
    month: string;
    balance: number;
    dueDate: string;
    unitLabel: string;
  },
  owner: string,
) {
  const first = firstName(c.tenantName);
  return `Hi ${first}, a gentle reminder that rent for ${c.unitLabel} for ${monthLabel(c.month, true, "en")} (${rupees(c.balance)}) was due on ${dueLabel(c.dueDate)}. You can pay by UPI from the pOS app and tap "I have paid". Thank you! – ${owner}`;
}
export function balanceReminderText(t: { fullName: string; balance?: number; unitLabel: string }, owner: string) {
  const first = firstName(t.fullName);
  return `Hi ${first}, a gentle reminder that ${rupees(t.balance ?? 0)} rent is pending${t.unitLabel ? ` for ${t.unitLabel}` : ""}. You can pay by UPI from the pOS app and tap "I have paid". Thank you! – ${owner}`;
}
export function arrearsReminderText(c: { tenantName: string; unitLabel: string; months: string[]; total: number }, owner: string) {
  const first = firstName(c.tenantName);
  const sorted = [...new Set(c.months)].sort();
  const names = sorted.map((m, i) => (i === sorted.length - 1 || sorted[i + 1].slice(0, 4) !== m.slice(0, 4) ? monthLabel(m, true, "en") : monthName(m, "en")));
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
  return `Hi ${first}, a gentle reminder that rent${c.unitLabel ? ` for ${c.unitLabel}` : ""} is pending for ${list}: ${rupees(c.total)} in all. You can pay by UPI from the pOS app and tap "I have paid". Thank you! – ${owner}`;
}
export function telLink(phone: string) {
  return `tel:${phoneE164(phone) ?? (phone || "").replace(/[^\d+]/g, "")}`;
}
export function upcomingReminderText(
  c: {
    tenantName: string;
    month: string;
    balance: number;
    dueDate: string;
    unitLabel: string;
  },
  owner: string,
) {
  const first = firstName(c.tenantName);
  return `Hi ${first}, a quick heads-up that rent for ${c.unitLabel} for ${monthLabel(c.month, true, "en")} (${rupees(c.balance)}) is due on ${dueLabel(c.dueDate)}. You can pay by UPI from the pOS app and tap "I have paid". Thank you! – ${owner}`;
}

export const RECEIPT_CODE = /^[0-9a-z]{1,10}-[\w-]{12}$/;

export function extractReceiptCode(input: string): string {
  const text = input.trim();
  const candidate = /\/verify\/([^/?#\s]+)/.exec(text)?.[1] ?? text;
  try {
    return decodeURIComponent(candidate).trim();
  } catch {
    return "";
  }
}
