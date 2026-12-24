export const DAY_MS = 86_400_000;

export const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const MONTHS_SHORT_EN = MONTHS_EN.map((m) => m.slice(0, 3));

const monthWith = (names: string[]) => (month: string) => `${names[Number(month.slice(5, 7)) - 1] ?? ""} ${month.slice(0, 4)}`.trim();

export const monthLong = monthWith(MONTHS_EN);

export const monthMedium = monthWith(MONTHS_SHORT_EN);

export const METHOD_LABEL: Record<string, string> = {
  upi: "UPI",
  cash: "Cash",
  bank: "Bank transfer",
};

const INR = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

export function rupees(n: number | null | undefined) {
  const value = n ?? 0;
  const digits = INR.format(Math.abs(value));
  return `${value < 0 && digits !== "0" ? "-" : ""}₹${digits}`;
}

export function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"],
    v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

export const addDays = (iso: string, n: number) => new Date(Date.parse(iso.slice(0, 10)) + n * DAY_MS).toISOString().slice(0, 10);

const HONORIFIC = /^(mr|mrs|ms|miss|mx|dr|prof|shri|sri|smt|kum|km|m\/s|messrs)\.?$/i;

export const firstName = (n: string) => {
  const words = (n || "").split(/[\s&]+/).filter(Boolean);
  return words.find((w) => !HONORIFIC.test(w)) ?? words[0] ?? "";
};
