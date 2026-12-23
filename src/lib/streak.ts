export interface StreakRow {
  id: number;
  month: string;
  dueDate: string;
  status: string;
  overdue: boolean;
  payments: { status: string; paidOn: string }[];
}

type Mark = "ontime" | "late" | "overdue" | "awaiting" | "open";

export const MARK_LABEL: Record<Mark, string> = {
  ontime: "Paid on time",
  late: "Paid late",
  overdue: "Overdue",
  awaiting: "To confirm",
  open: "Not due yet",
};

export function settledOn(r: StreakRow): string | undefined {
  return r.payments
    .filter((p) => p.status === "confirmed")
    .map((p) => p.paidOn.slice(0, 10))
    .sort()
    .pop();
}

export function markOf(r: StreakRow): Mark {
  if (r.status === "paid") {
    const on = settledOn(r);
    return on && on > r.dueDate.slice(0, 10) ? "late" : "ontime";
  }
  if (r.status === "awaiting") return "awaiting";
  if (r.overdue || r.status === "overdue") return "overdue";
  return "open";
}

interface Streak<R extends StreakRow = StreakRow> {
  streak: number;
  recent: { r: R; mark: Mark }[];
  onTime: number;
  settled: number;
}

export function onTimeStreak<R extends StreakRow>(ledger: readonly R[]): Streak<R> {
  const months = [...ledger].sort((a, b) => b.month.localeCompare(a.month));
  let streak = 0;
  let started = false;
  for (const r of months) {
    const m = markOf(r);
    if (!started && (m === "open" || m === "awaiting")) continue;
    started = true;
    if (m !== "ontime") break;
    streak++;
  }
  const recent = months
    .slice(0, 12)
    .reverse()
    .map((r) => ({ r, mark: markOf(r) }));
  const onTime = recent.filter((x) => x.mark === "ontime").length;
  const settled = recent.filter((x) => x.mark === "ontime" || x.mark === "late").length;
  return { streak, recent, onTime, settled };
}
