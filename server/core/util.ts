import { cleanText, isoDate, parseWhole } from "../../shared/validate.ts";
import { addDays, daysBetween } from "../../shared/format.ts";
import pkg from "../../package.json" with { type: "json" };

export { cleanLine, idParam } from "../../shared/validate.ts";

export { addDays, daysBetween };

const enc = new TextEncoder();

export function todayIST(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
export const startOfDayIST = (day: string) => new Date(`${day}T00:00:00+05:30`);
export function monthOf(d: string): string {
  return d.slice(0, 7);
}
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
export function daysInMonth(month: string): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function dueDateFor(month: string, dueDay: number): string {
  const d = Math.min(Math.max(1, dueDay), daysInMonth(month));
  return `${month}-${String(d).padStart(2, "0")}`;
}
export function chargeDueDate(month: string, dueDay: number, startDate: string): string {
  const d = dueDateFor(month, dueDay);
  return monthOf(startDate) === month && startDate > d ? startDate : d;
}
export function defaultLeaseEnd(startDate: string): string {
  return addDays(dueDateFor(addMonths(monthOf(startDate), 11), Number(startDate.slice(8, 10))), -1);
}

type ChargeStatus = "upcoming" | "due" | "partial" | "awaiting" | "paid" | "overdue";

export function computeStatus(
  c: { amount: number; dueDate: string },
  pays: { amount: number; status: string }[],
  today = todayIST(),
): {
  status: ChargeStatus;
  paid: number;
  pending: number;
  balance: number;
  overdue: boolean;
} {
  let paid = 0;
  let pending = 0;
  for (const p of pays) {
    if (p.status === "confirmed") paid += p.amount;
    else if (p.status === "pending") pending += p.amount;
  }
  const balance = Math.max(0, c.amount - paid);
  const overdue = balance > 0 && today > c.dueDate;
  let status: ChargeStatus;
  if (balance === 0) status = "paid";
  else if (pending > 0) status = "awaiting";
  else if (paid > 0) status = "partial";
  else if (overdue) status = "overdue";
  else if (daysBetween(today, c.dueDate) > 7) status = "upcoming";
  else status = "due";
  return { status, paid, pending, balance, overdue };
}

export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const list = out.get(key);
    if (list) list.push(item);
    else out.set(key, [item]);
  }
  return out;
}

export function randomToken(bytes = 18): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}
export function randomPin(): string {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, "0");
}

export function detectImageMime(bytes: ArrayBuffer | Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a)
    return "image/png";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)
    return "image/webp";
  return null;
}

const hmacKeys = new Map<string, CryptoKey>();
async function hmacKey(secret: string): Promise<CryptoKey> {
  let k = hmacKeys.get(secret);
  if (!k) {
    k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    hmacKeys.set(secret, k);
  }
  return k;
}
export async function hmacText(secret: string, text: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(text))));
}
export async function signPath(secret: string, key: string): Promise<string> {
  const exp = Math.ceil((Date.now() / 1000 + 3600) / 3600) * 3600;
  const mac = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`${key}.${exp}`));
  return `/api/photos/${encodeURIComponent(key)}?exp=${exp}&sig=${base64url(new Uint8Array(mac))}`;
}
export async function verifySignature(secret: string, key: string, exp: string, sig: string): Promise<boolean> {
  const n = Number(exp);
  if (!Number.isFinite(n) || n < Date.now() / 1000 || !/^[\w-]{43}$/.test(sig)) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret), fromBase64url(sig) as BufferSource, enc.encode(`${key}.${n}`));
}

export function isPhotoKey(k: string): boolean {
  return /^p_[\w-]{16,64}\.(jpg|png|webp)$/.test(k);
}

export const photoMime = (key: string) => (key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");

export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((v) => crypto.subtle.digest("SHA-256", enc.encode(v))));
  const p = new Uint8Array(x);
  const q = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < p.length; i++) diff |= p[i] ^ q[i];
  return diff === 0 && a.length === b.length;
}

export function cleanStr(v: unknown, max = 500): string {
  return cleanText(v, max);
}
export function cleanInt(v: unknown, min = 0, max = 100_000_000): number | null {
  return parseWhole(v, min, max);
}
export function cleanDate(v: unknown): string | null {
  return isoDate(v);
}
export function optionalDate(v: unknown, fallback: string): string | null {
  return v === undefined || v === null || v === "" ? fallback : isoDate(v);
}
export function oneOf<T extends string>(v: unknown, opts: readonly T[]): T | null {
  return typeof v === "string" && (opts as readonly string[]).includes(v) ? (v as T) : null;
}

const MAX_ITERATIONS = 100_000;
const PIN_ITERATIONS = 1_000;
const PIN_TAG = "p2";
const OLD_PIN_TAG = "p1";

export function base64url(b: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < b.length; i++) bin += String.fromCharCode(b[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromBase64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
}

async function derive(secret: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}

function pepperedPin(pin: string, secret: string): Promise<string> {
  return hmacText(secret, `pos-pin:${pin.normalize("NFKC")}`);
}

export async function hashPin(pin: string, secret: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${PIN_TAG}$${PIN_ITERATIONS}$${base64url(salt)}$${base64url(await derive(await pepperedPin(pin, secret), salt, PIN_ITERATIONS))}`;
}

export async function verifyPin(pin: string, stored: string, secret: string): Promise<boolean> {
  const [tag, iter, salt, hash] = stored.split("$");
  const n = Number(iter);
  if ((tag !== PIN_TAG && tag !== OLD_PIN_TAG) || !salt || !hash || !Number.isInteger(n) || n < 1 || n > MAX_ITERATIONS) return false;
  const expected = fromBase64url(hash);
  const actual = await derive(tag === PIN_TAG ? await pepperedPin(pin, secret) : pin, fromBase64url(salt), n);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

export async function sha256(s: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
  return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
}

export function offlineKey(v: unknown): string | null {
  return typeof v === "string" && /^[\w-]{8,64}$/.test(v) ? v : null;
}

export function pgErrorOf(e: unknown): { code?: string; constraint_name?: string; message?: string } | null {
  for (let cur = e, depth = 0; cur && typeof cur === "object" && depth < 5; depth++) {
    const c = cur as { code?: unknown; cause?: unknown };
    if (typeof c.code === "string" && /^[0-9A-Z]{5}$/.test(c.code)) return cur as never;
    cur = c.cause;
  }
  return null;
}

export function isClientKeyConflict(e: unknown): boolean {
  const pg = pgErrorOf(e);
  if (!pg || pg.code !== "23505") return false;
  return /client_key/i.test(pg.constraint_name ?? "") || /client_key/i.test(pg.message ?? "");
}

export const KEY_TAKEN = "This entry was already saved by someone else. Discard it and add it again.";

export function isUniqueConflict(e: unknown, index: string): boolean {
  const pg = pgErrorOf(e);
  if (!pg || pg.code !== "23505") return false;
  return pg.constraint_name === index || (pg.message ?? "").includes(`"${index}"`);
}

export interface RequestGeo {
  city?: unknown;
  region?: unknown;
  country?: unknown;
}

const MAX = 80;
const part = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 40) : "");

let countries: Intl.DisplayNames | null | undefined;
function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code) || code === "XX" || code === "T1") return "";
  if (countries === undefined) {
    try {
      countries = new Intl.DisplayNames(["en"], { type: "region" });
    } catch {
      countries = null;
    }
  }
  return countries?.of(code) ?? code;
}

export function locationLabel(cf: RequestGeo | null | undefined): string {
  if (!cf) return "";
  const country = countryName(part(cf.country).toUpperCase());
  const place = part(cf.city) || part(cf.region);
  return [place, country]
    .filter(Boolean)
    .filter((v, i, all) => all.indexOf(v) === i)
    .join(", ")
    .slice(0, MAX);
}

export const APP_VERSION: string = pkg.version;

type Bindings = Record<string, unknown>;
let overrides: Bindings = {};
let pagesEnv: Bindings = {};

export function usePagesEnv(values: Bindings) {
  pagesEnv = values;
}

export function setBindings(values: Bindings) {
  overrides = { ...values };
}

function raw(name: string): unknown {
  if (name in overrides) return overrides[name];
  if (typeof pagesEnv[name] === "string") return pagesEnv[name];
  return (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.[name];
}

export class NotConfiguredError extends Error {
  constructor(what: string) {
    super(`${what} is not configured`);
    this.name = "NotConfiguredError";
  }
}

export class UpstreamError extends Error {
  readonly status: number;
  constructor(what: string, status: number) {
    super(`${what} answered ${status}`);
    this.name = "UpstreamError";
    this.status = status;
  }
}

export function env(name: string): string | undefined {
  const v = raw(name);
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}
