import { addMonths, chargeDueDate, monthOf } from "../core/util.ts";

export interface OpenMonth {
  chargeId: number | null;
  month: string;
  dueDate: string;
  amount: number;
  extra: number;
  paid: number;
  balance: number;
}

export interface PlanLine extends OpenMonth {
  applied: number;
  balanceAfter: number;
  advance: boolean;
}

export type AllocationRequest = { amount: number } | { throughMonth: string };

type AllocationResult =
  | {
      ok: true;
      lines: PlanLine[];
      total: number;
      max: number;
      maxMonth: string | null;
    }
  | {
      ok: false;
      code: "nothing_due" | "over_max" | "beyond_limit" | "bad_amount";
      max: number;
      maxMonth: string | null;
    };

export function upcomingMonths(
  t: {
    startDate: string;
    endDate: string | null;
    status: string;
    rent: number;
    dueDay: number;
    moveOutDate?: string | null;
  },
  billedMonths: Iterable<string>,
  current: string,
  maxAhead: number,
): OpenMonth[] {
  if (t.status !== "active" || maxAhead < 1) return [];
  const billed = new Set(billedMonths);
  const start = monthOf(t.startDate);
  let m = start > current ? start : addMonths(current, 1);
  let last = addMonths(current, maxAhead);
  if (t.endDate && monthOf(t.endDate) < last) last = monthOf(t.endDate);
  if (t.moveOutDate && monthOf(t.moveOutDate) < last) last = monthOf(t.moveOutDate);
  const out: OpenMonth[] = [];
  for (; m <= last; m = addMonths(m, 1)) {
    if (billed.has(m)) continue;
    out.push({
      chargeId: null,
      month: m,
      dueDate: chargeDueDate(m, t.dueDay, t.startDate),
      amount: t.rent,
      extra: 0,
      paid: 0,
      balance: t.rent,
    });
  }
  return out;
}

export function allocate(open: OpenMonth[], req: AllocationRequest, current: string): AllocationResult {
  const months = open.filter((o) => o.balance > 0).sort((a, b) => a.month.localeCompare(b.month));
  const max = months.reduce((s, o) => s + o.balance, 0);
  const maxMonth = months.length ? months[months.length - 1].month : null;
  if (!months.length) return { ok: false, code: "nothing_due", max: 0, maxMonth: null };

  let remaining: number;
  if ("throughMonth" in req) {
    if (!/^\d{4}-\d{2}$/.test(req.throughMonth)) return { ok: false, code: "beyond_limit", max, maxMonth };
    if (maxMonth && req.throughMonth > maxMonth) return { ok: false, code: "beyond_limit", max, maxMonth };
    remaining = months.filter((o) => o.month <= req.throughMonth).reduce((s, o) => s + o.balance, 0);
    if (remaining <= 0) return { ok: false, code: "nothing_due", max, maxMonth };
  } else {
    if (!Number.isInteger(req.amount) || req.amount < 1) return { ok: false, code: "bad_amount", max, maxMonth };
    if (req.amount > max) return { ok: false, code: "over_max", max, maxMonth };
    remaining = req.amount;
  }

  const lines: PlanLine[] = [];
  for (const o of months) {
    if (remaining <= 0) break;
    const applied = Math.min(o.balance, remaining);
    remaining -= applied;
    lines.push({
      ...o,
      applied,
      balanceAfter: o.balance - applied,
      advance: o.month > current,
    });
  }
  return {
    ok: true,
    lines,
    total: lines.reduce((s, l) => s + l.applied, 0),
    max,
    maxMonth,
  };
}

export function monthSpan(months: string[]): { from: string; to: string } | null {
  if (!months.length) return null;
  const sorted = [...months].sort();
  return { from: sorted[0], to: sorted[sorted.length - 1] };
}
