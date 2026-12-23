const trim = (s: string) => s.replace(/\.0$/, "");

export function compactRupees(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 1e7) return `${sign}₹${trim((a / 1e7).toFixed(a >= 1e8 ? 0 : 1))}Cr`;
  if (a >= 1e5) return `${sign}₹${trim((a / 1e5).toFixed(a >= 1e6 ? 0 : 1))}L`;
  if (a >= 1e3) return `${sign}₹${trim((a / 1e3).toFixed(a >= 1e4 ? 0 : 1))}k`;
  return `${sign}₹${Math.round(a)}`;
}

export function niceMax(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 1000;
  const p = 10 ** Math.floor(Math.log10(n));
  const f = n / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

export function stepIndex(key: string, i: number, n: number): number | null {
  if (n <= 0) return null;
  if (key === "ArrowLeft" || key === "ArrowDown") return Math.max(0, i - 1);
  if (key === "ArrowRight" || key === "ArrowUp") return Math.min(n - 1, i + 1);
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}
