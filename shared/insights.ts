import { addDays, daysBetween, firstName, ordinal, rupees } from "./format.ts";

export { daysBetween, ordinal };

interface InsightPayment {
  amount: number;
  status: string;
  paidOn: string;
}
interface InsightRow {
  id: number;
  month: string;
  amount: number;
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
  payments: InsightPayment[];
}

export type InsightKind = "forecast" | "allPaid" | "dueSoon" | "late" | "pace" | "partial";
type Vars = Record<string, string | number>;

export interface Insight<R extends InsightRow = InsightRow> {
  id: string;
  kind: InsightKind;
  title: string;
  titleVars?: Vars;
  text: string;
  textVars?: Vars;
  rows?: R[];
  to?: string;
  meter?: { now: number; expected: number };
}

export function prevMonth(m: string) {
  const [y, mm] = m.split("-").map(Number);
  return mm === 1 ? `${y - 1}-12` : `${y}-${String(mm - 1).padStart(2, "0")}`;
}

const confirmed = (r: InsightRow) => r.payments.filter((p) => p.status === "confirmed");

export function daysLate(r: InsightRow, today: string): number | null {
  if (r.amount <= 0) return null;
  if (r.balance <= 0) {
    const last = confirmed(r)
      .map((p) => p.paidOn)
      .filter(Boolean)
      .sort()
      .at(-1);
    return last ? daysBetween(r.dueDate, last) : null;
  }
  return r.dueDate < today ? daysBetween(r.dueDate, today) : null;
}

export interface History {
  months: number;
  paidInFull: number;
  late: number;
  avgLate: number;
  usualDay: number | null;
}

export function tenantHistory(rows: InsightRow[], tenancyId: number, month: string, today: string): History {
  const past = rows
    .filter((r) => r.tenancyId === tenancyId && r.month < month && r.amount > 0)
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, 6);
  let paidInFull = 0,
    late = 0,
    lateDays = 0;
  const days: number[] = [];
  for (const r of past) {
    if (r.balance <= 0) paidInFull++;
    const d = daysLate(r, today);
    if (d !== null && d > 3) {
      late++;
      lateDays += d;
    }
    for (const p of confirmed(r)) if (p.paidOn) days.push(Number(p.paidOn.slice(8, 10)));
  }
  days.sort((a, b) => a - b);
  return {
    months: past.length,
    paidInFull,
    late,
    avgLate: late ? Math.round(lateDays / late) : 0,
    usualDay: days.length >= 2 ? days[Math.floor(days.length / 2)] : null,
  };
}

function likelihood(h: History) {
  if (!h.months) return 0.75;
  return (h.paidInFull + 0.75) / (h.months + 1);
}

export function buildInsights<R extends InsightRow>(rows: R[], month: string, today: string, limit = 4): Insight<R>[] {
  const now = rows.filter((r) => r.month === month && r.amount > 0);
  if (!now.length) return [];
  const out: Insight<R>[] = [];
  const due = now.reduce((s, r) => s + r.amount, 0);
  const paid = now.reduce((s, r) => s + Math.min(r.amount, r.paid), 0);
  const histories = new Map<number, History>();
  const hist = (r: R) => {
    let h = histories.get(r.tenancyId);
    if (!h) histories.set(r.tenancyId, (h = tenantHistory(rows, r.tenancyId, month, today)));
    return h;
  };

  const soon = now
    .filter((r) => r.balance > 0 && r.pending === 0 && !r.overdue)
    .map((r) => ({ r, d: daysBetween(today, r.dueDate) }))
    .filter((x) => x.d >= 0 && x.d <= 3)
    .sort((a, b) => a.d - b.d);
  if (soon.length) {
    const one = soon.length === 1 ? soon[0] : null;
    const usual = one ? hist(one.r).usualDay : null;
    out.push({
      id: `dueSoon:${month}:${soon.map((x) => x.r.id).join(",")}`,
      kind: "dueSoon",
      title: one
        ? one.d === 0
          ? "{name}'s rent is due today"
          : one.d === 1
            ? "{name}'s rent is due tomorrow"
            : "{name}'s rent is due in {n} days"
        : "{n} rents due in the next 3 days",
      titleVars: one ? { name: firstName(one.r.tenantName), n: one.d } : { n: soon.length },
      text: usual
        ? "{amount} due. They usually pay around the {day}. A friendly heads-up now means fewer late payments."
        : "{amount} due. A friendly heads-up before the due date means fewer late payments.",
      textVars: {
        amount: rupees(soon.reduce((s, x) => s + x.r.balance, 0)),
        day: usual ? ordinal(usual) : "",
        dayNum: usual ?? "",
      },
      rows: soon.map((x) => x.r),
    });
  }

  const late = now
    .filter((r) => r.balance > 0 && r.pending === 0)
    .map((r) => ({ r, h: hist(r) }))
    .filter((x) => x.h.late >= 2)
    .sort((a, b) => b.h.late - a.h.late || b.h.avgLate - a.h.avgLate)
    .slice(0, 2);
  for (const { r, h } of late) {
    out.push({
      id: `late:${month}:${r.tenancyId}`,
      kind: "late",
      title: "{name} often pays late",
      titleVars: { name: firstName(r.tenantName) },
      text: "Late {late} of the last {months} months, by about {days} days. A reminder 2 days before the due date helps.",
      textVars: { late: h.late, months: h.months, days: h.avgLate },
      rows: r.tenantPhone ? [r] : [],
      to: `/tenants/${r.tenantId}`,
    });
  }

  if (paid >= due) {
    out.push({
      id: `allPaid:${month}`,
      kind: "allPaid",
      title: "Every rent this month is in",
      text: now.length === 1 ? "{amount} collected. Nothing left to chase." : "{amount} collected from {n} tenants. Nothing left to chase.",
      textVars: { amount: rupees(paid), n: now.length },
    });
  } else {
    let expected = paid;
    for (const r of now) {
      if (r.balance <= 0) continue;
      const claimed = Math.min(r.balance, r.pending);
      expected += claimed * 0.95 + (r.balance - claimed) * likelihood(hist(r));
    }
    expected = Math.min(due, Math.round(expected / 100) * 100);
    const open = now.filter((r) => r.balance > 0).length;
    out.push({
      id: `forecast:${month}`,
      kind: "forecast",
      title: "On track to collect {expected} of {due}",
      titleVars: { expected: rupees(expected), due: rupees(due) },
      text:
        open === 1
          ? "1 tenant still to pay. Forecast from how each tenant paid in recent months."
          : "{n} tenants still to pay. Forecast from how each tenant paid in recent months.",
      textVars: { n: open },
      meter: { now: due ? paid / due : 0, expected: due ? expected / due : 0 },
      to: "/rent",
    });
  }

  const partial = now.filter((r) => r.status === "partial" && r.balance > 0);
  if (partial.length) {
    out.push({
      id: `partial:${month}`,
      kind: "partial",
      title: partial.length === 1 ? "{name} paid only part of the rent" : "{n} tenants paid only part of the rent",
      titleVars: { name: firstName(partial[0].tenantName), n: partial.length },
      text: "{amount} is still open on part-paid rent this month.",
      textVars: { amount: rupees(partial.reduce((s, r) => s + r.balance, 0)) },
      to: "/rent",
    });
  }

  const day = Number(today.slice(8, 10));
  const prev = prevMonth(month);
  const before = rows.filter((r) => r.month === prev && r.amount > 0);
  if (before.length && day >= 3 && paid < due) {
    const [py, pm] = prev.split("-").map(Number);
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const cutoff = `${prev}-${String(Math.min(day, lastDay)).padStart(2, "0")}`;
    const share = (list: R[], until: string) => {
      const total = list.reduce((s, r) => s + r.amount, 0);
      const got = list.reduce(
        (s, r) =>
          s +
          confirmed(r)
            .filter((p) => p.paidOn && p.paidOn <= until)
            .reduce((t, p) => t + p.amount, 0),
        0,
      );
      return total ? Math.min(1, got / total) : 0;
    };
    const diff = Math.round((share(now, today) - share(before, cutoff)) * 100);
    if (Math.abs(diff) >= 10)
      out.push({
        id: `pace:${month}`,
        kind: "pace",
        title: diff > 0 ? "Collections are ahead of last month" : "Collections are behind last month",
        text:
          diff > 0
            ? "{pts}% more of the rent is in than at this point last month."
            : "{pts}% less of the rent is in than at this point last month. Reminders now can close the gap.",
        textVars: { pts: Math.abs(diff) },
        to: diff > 0 ? undefined : "/rent?view=overdue",
      });
  }

  return out.slice(0, limit);
}

interface InsightAlert<R extends InsightRow = InsightRow> {
  kind: "dueTomorrow" | "lateAgain";
  row: R;
  dedupe: string;
  title: string;
  body: string;
}

export function insightAlerts<R extends InsightRow>(rows: R[], month: string, today: string): InsightAlert<R>[] {
  const out: InsightAlert<R>[] = [];
  const now = rows.filter((r) => r.month === month && r.amount > 0 && r.balance > 0 && r.pending === 0);
  for (const r of now) {
    const d = daysBetween(today, r.dueDate);
    const name = firstName(r.tenantName) || "A tenant";
    if (d === 1) {
      out.push({
        kind: "dueTomorrow",
        row: r,
        dedupe: `insight_due:${r.id}:${r.dueDate}`,
        title: `${name}'s rent is due tomorrow`,
        body: `${rupees(r.balance)} due. A friendly heads-up now means fewer late payments.`,
      });
      continue;
    }
    if (d < 0) {
      const h = tenantHistory(rows, r.tenancyId, month, today);
      if (h.late < 2) continue;
      out.push({
        kind: "lateAgain",
        row: r,
        dedupe: `insight_late:${r.tenancyId}:${month}`,
        title: `${name} is late again`,
        body: `${rupees(r.balance)} was due ${-d === 1 ? "yesterday" : `${-d} days ago`}. Late ${h.late} of the last ${h.months} months.`,
      });
    }
  }
  return out;
}

export type PatternMark = "early" | "onTime" | "late" | "veryLate" | "unpaid";

export interface PatternMonth {
  month: string;
  offset: number;
  mark: PatternMark;
}

export interface PaymentForecast {
  history: PatternMonth[];
  onTime: number;
  score: number;
  usualOffset: number | null;
  confidence: "low" | "medium" | "high";
  trend: "better" | "worse" | "steady" | null;
  open: { id: number; month: string; dueDate: string; balance: number } | null;
  state: "clear" | "awaiting" | "expected" | "overdue";
  expectedOn: string | null;
  nudgeOn: string | null;
}

const markFor = (offset: number, paid: boolean): PatternMark =>
  !paid ? "unpaid" : offset < 0 ? "early" : offset === 0 ? "onTime" : offset <= 3 ? "late" : "veryLate";

const MARK_SCORE: Record<PatternMark, number> = { early: 1, onTime: 1, late: 0.6, veryLate: 0.25, unpaid: 0 };

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

export function forecastPayment(rows: InsightRow[], tenancyId: number, today: string): PaymentForecast {
  const thisMonth = today.slice(0, 7);
  const mine = rows.filter((r) => r.tenancyId === tenancyId && r.amount > 0).sort((a, b) => a.month.localeCompare(b.month));

  const history: PatternMonth[] = [];
  for (const r of mine) {
    if (r.month > thisMonth) continue;
    if (r.balance <= 0) {
      const last = confirmed(r)
        .map((p) => p.paidOn?.slice(0, 10))
        .filter(Boolean)
        .sort()
        .at(-1);
      if (!last) continue;
      const offset = Math.max(-15, Math.min(60, daysBetween(r.dueDate, last)));
      history.push({ month: r.month, offset, mark: markFor(offset, true) });
    } else if (r.dueDate < today) {
      history.push({ month: r.month, offset: Math.min(60, daysBetween(r.dueDate, today)), mark: "unpaid" });
    }
  }
  const recent = history.slice(-6);

  let weight = 0,
    total = 0;
  recent.forEach((m, i) => {
    const w = Math.pow(0.85, recent.length - 1 - i);
    weight += w;
    total += w * MARK_SCORE[m.mark];
  });
  const score = recent.length ? Math.round((100 * total) / weight) : 0;
  const onTime = recent.filter((m) => m.mark === "early" || m.mark === "onTime").length;

  const paidOffsets = recent.filter((m) => m.mark !== "unpaid").map((m) => m.offset);
  const usualOffset = paidOffsets.length >= 2 ? median(paidOffsets) : null;
  const spread = paidOffsets.length >= 2 ? Math.max(...paidOffsets) - Math.min(...paidOffsets) : Infinity;
  const confidence: PaymentForecast["confidence"] = paidOffsets.length >= 5 && spread <= 6 ? "high" : paidOffsets.length >= 3 ? "medium" : "low";

  let trend: PaymentForecast["trend"] = null;
  if (recent.length >= 5) {
    const avg = (xs: PatternMonth[]) => xs.reduce((s, m) => s + Math.max(0, m.offset), 0) / xs.length;
    const half = Math.floor(recent.length / 2);
    const diff = avg(recent.slice(-half)) - avg(recent.slice(0, recent.length - half));
    trend = diff <= -3 ? "better" : diff >= 3 ? "worse" : "steady";
  }

  const openRow = mine.find((r) => r.balance > 0 && r.month <= thisMonth) ?? mine.find((r) => r.balance > 0 && daysBetween(today, r.dueDate) <= 10);
  const open = openRow ? { id: openRow.id, month: openRow.month, dueDate: openRow.dueDate, balance: openRow.balance } : null;

  let state: PaymentForecast["state"] = "clear";
  let expectedOn: string | null = null;
  let nudgeOn: string | null = null;
  if (open && openRow) {
    if (openRow.pending > 0) state = "awaiting";
    else {
      const likely = addDays(open.dueDate, usualOffset ?? 0);
      if (open.dueDate < today && likely < today) state = "overdue";
      else {
        state = "expected";
        expectedOn = likely < today ? today : likely;
      }
      const habituallyLate = (usualOffset ?? 0) > 0 || (recent.length >= 2 && score < 80);
      const nudge = addDays(open.dueDate, -2);
      if (habituallyLate && nudge >= today) nudgeOn = nudge;
    }
  }

  return { history: recent, onTime, score, usualOffset, confidence, trend, open, state, expectedOn, nudgeOn };
}
