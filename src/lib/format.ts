import { parseAmount, phoneE164 } from "../../shared/validate.ts";
import { getLocale, intlLocale, tr, type Locale } from "./i18n.ts";
import { ordinal, rupees } from "../../shared/format.ts";

export { addDays, firstName, rupees } from "../../shared/format.ts";

export function parseRentAmount(input: string, minimum = 0): number | null {
  const r = parseAmount(input, {
    min: minimum,
    blank: minimum === 0 ? 0 : undefined,
  });
  return r.ok ? r.value : null;
}

export function amountOrZero(input: string): number {
  const r = parseAmount(input, { min: 0, blank: 0 });
  return r.ok ? r.value : 0;
}

const MONTHS: Record<Locale, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  hi: ["जन॰", "फ़र॰", "मार्च", "अप्रैल", "मई", "जून", "जुल॰", "अग॰", "सित॰", "अक्टू॰", "नव॰", "दिस॰"],
};
const MONTHS_LONG: Record<Locale, string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  hi: ["जनवरी", "फ़रवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"],
};
export function monthLabel(m: string, long = false, locale: Locale = getLocale()) {
  const [y, mm] = m.split("-").map(Number);
  return `${(long ? MONTHS_LONG : MONTHS)[locale][mm - 1]} ${y}`;
}
export function monthName(m: string, locale: Locale = getLocale()) {
  return MONTHS_LONG[locale][Number(m.split("-")[1]) - 1];
}
export function monthShort(m: string, locale: Locale = getLocale()) {
  return MONTHS[locale][Number(m.split("-")[1]) - 1];
}
const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
export function istDay(d: string): string {
  if (d.length <= 10 || !/T\d{2}:/.test(d)) return d.slice(0, 10);
  const t = Date.parse(d);
  return Number.isNaN(t) ? d.slice(0, 10) : IST_DAY.format(t);
}
export function dateLabel(d: string | null | undefined, withYear = false, locale: Locale = getLocale()) {
  if (!d) return "";
  const [y, m, day] = istDay(d).split("-").map(Number);
  return `${day} ${MONTHS[locale][m - 1]}${withYear ? ` ${y}` : ""}`;
}
export function timeLabel(iso: string, locale: Locale = getLocale()) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).format(t);
}
export function todayISO() {
  return IST_DAY.format(new Date());
}
export function daysFromToday(d: string) {
  return Math.round((Date.parse(d) - Date.parse(todayISO())) / 86400000);
}
export function relTime(iso: string | Date, locale: Locale = getLocale()) {
  const t = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return tr("Just now", undefined, locale);
  if (s < 3600) return tr("{n}m ago", { n: Math.floor(s / 60) }, locale);
  if (s < 86400) return tr("{n}h ago", { n: Math.floor(s / 3600) }, locale);
  if (s < 86400 * 7) return tr("{n}d ago", { n: Math.floor(s / 86400) }, locale);
  return dateLabel(new Date(t).toISOString(), true, locale);
}
export function activityLabel(lastActiveAt: string | null | undefined, devices: number, locale: Locale = getLocale()) {
  if (!lastActiveAt) return tr(devices ? "Signed in" : "Not signed in", undefined, locale);
  const t = Date.parse(lastActiveAt);
  const age = Math.max(0, (Date.now() - t) / 1000);
  const when =
    age < 60
      ? tr("Active just now", undefined, locale)
      : tr(age < 86400 * 7 ? "Active {when}" : "Last active {when}", { when: relTime(lastActiveAt, locale) }, locale);
  return devices ? when : tr("{value} · signed out", { value: when }, locale);
}
export function dueDayLabel(day: number, locale: Locale = getLocale()) {
  return tr("{day} of each month", { day: locale === "hi" ? day : ordinal(day) }, locale);
}
export function dueDayShort(day: number, locale: Locale = getLocale()) {
  return locale === "hi" ? tr("{day} of the month", { day }, locale) : ordinal(day);
}
export function greeting() {
  const h = Number(
    new Intl.DateTimeFormat("en-GB", {
      hour: "numeric",
      hourCycle: "h23",
      timeZone: "Asia/Kolkata",
    }).format(new Date()),
  );
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
export function longToday(locale: Locale = getLocale()) {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Kolkata",
  }).format(new Date());
}
export function initials(n: string) {
  const parts = (n || "")
    .replace(/\([^)]*\)?|\[[^\]]*\]?/g, " ")
    .replace(/&/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{M}\p{N}]/gu, ""))
    .filter(Boolean);
  const lead = (w: string | undefined) => (w ? ([...w][0] ?? "") : "");
  const out = lead(parts[0]) + (parts.length > 1 ? lead(parts[parts.length - 1]) : "");
  return (out || "?").toUpperCase();
}
const AV: [string, string][] = [
  ["#ff885e", "#ff516a"],
  ["#ffcd6a", "#ffa85c"],
  ["#82b1ff", "#665fff"],
  ["#a0de7e", "#54cb68"],
  ["#53edd6", "#28c9b7"],
  ["#72d5fd", "#2a9ef1"],
  ["#e0a2f3", "#d669ed"],
];
function avatarPair(n: string): [string, string] {
  let h = 0;
  for (const ch of n) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return AV[h % AV.length];
}
export function avatarGradient(n: string) {
  const [top, bottom] = avatarPair(n);
  return `linear-gradient(180deg, ${top}, ${bottom})`;
}
export function phoneLabel(p: string | null | undefined) {
  const raw = (p ?? "").trim();
  const e = phoneE164(raw);
  if (!e) return raw;
  return e.startsWith("+91") ? `+91 ${e.slice(3, 8)} ${e.slice(8)}` : raw;
}

export function batchNote(b: { amount: number; months: number; from: string; to: string } | null | undefined) {
  if (!b || b.months < 2) return "";
  const span = b.from && b.to ? (b.from === b.to ? monthLabel(b.from) : `${monthLabel(b.from)} – ${monthLabel(b.to)}`) : "";
  const note = tr("Part of {amount} for {n} months", { amount: rupees(b.amount), n: b.months });
  return span ? `${note} · ${span}` : note;
}

export function nextDueDate(today: string, dueDay: number): string {
  const [y, m] = today.split("-").map(Number);
  const make = (yy: number, mm: number) => {
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
    return `${yy}-${String(mm).padStart(2, "0")}-${String(Math.min(dueDay, last)).padStart(2, "0")}`;
  };
  return m === 12 ? make(y + 1, 1) : make(y, m + 1);
}
