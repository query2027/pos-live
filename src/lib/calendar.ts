const pad = (n: number) => String(n).padStart(2, "0");

export function shiftMonth(m: string, by: number): string {
  const [y, mm] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mm - 1 + by, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

export function daysIn(m: string): number {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).getUTCDate();
}

export function firstWeekday(m: string): number {
  return new Date(`${m}-01T00:00:00Z`).getUTCDay();
}

export function monthCells(m: string): (string | null)[] {
  const cells: (string | null)[] = [
    ...Array.from({ length: firstWeekday(m) }, () => null),
    ...Array.from({ length: daysIn(m) }, (_, i) => `${m}-${pad(i + 1)}`),
  ];
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function shiftDay(d: string, by: number): string {
  const t = new Date(`${d.slice(0, 10)}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + by);
  return t.toISOString().slice(0, 10);
}

export function shiftDayByMonths(d: string, by: number): string {
  const m = shiftMonth(d.slice(0, 7), by);
  const day = Math.min(Number(d.slice(8, 10)), daysIn(m));
  return `${m}-${pad(day)}`;
}

export function dayForKey(d: string, key: string, shift = false): string | null {
  const wd = new Date(`${d.slice(0, 10)}T00:00:00Z`).getUTCDay();
  switch (key) {
    case "ArrowLeft":
      return shiftDay(d, -1);
    case "ArrowRight":
      return shiftDay(d, 1);
    case "ArrowUp":
      return shiftDay(d, -7);
    case "ArrowDown":
      return shiftDay(d, 7);
    case "Home":
      return shiftDay(d, -wd);
    case "End":
      return shiftDay(d, 6 - wd);
    case "PageUp":
      return shiftDayByMonths(d, shift ? -12 : -1);
    case "PageDown":
      return shiftDayByMonths(d, shift ? 12 : 1);
    default:
      return null;
  }
}

interface WeekRow {
  id: number;
  dueDate: string;
  status: string;
  amount: number;
  balance: number;
  followUp?: { promiseOn: string | null } | null;
}

interface WeekDay<R extends WeekRow = WeekRow> {
  day: string;
  due: R[];
  promised: R[];
  amount: number;
  top: string | null;
}

const WEEK_RANK: Record<string, number> = {
  overdue: 0,
  awaiting: 1,
  partial: 2,
  due: 3,
  upcoming: 4,
  paid: 5,
};

export function weekAhead<R extends WeekRow>(rows: R[], today: string, n = 7): WeekDay<R>[] {
  const days: WeekDay<R>[] = Array.from({ length: n }, (_, i) => ({
    day: shiftDay(today, i),
    due: [],
    promised: [],
    amount: 0,
    top: null,
  }));
  const at = new Map(days.map((d) => [d.day, d]));
  for (const r of rows) {
    const d = at.get(r.dueDate.slice(0, 10));
    if (d) {
      d.due.push(r);
      d.amount += Math.max(0, r.balance);
    }
    const p = r.followUp?.promiseOn;
    const pd = p ? at.get(p.slice(0, 10)) : undefined;
    if (pd && r.balance > 0) {
      pd.promised.push(r);
      if (pd !== d) pd.amount += r.balance;
    }
  }
  for (const d of days) {
    d.due.sort((a, b) => (WEEK_RANK[a.status] ?? 9) - (WEEK_RANK[b.status] ?? 9));
    d.top = d.due[0]?.status ?? null;
  }
  return days;
}
