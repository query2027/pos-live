import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { appSecrets, db, photoUploads, rateLimits } from "../db/index.ts";
import type { Actor, Env } from "./auth.ts";
import { env, isPhotoKey, randomToken, signPath, base64url, safeEqual, detectImageMime } from "./util.ts";
import { putPhoto, MAX_PHOTO_BYTES } from "./storage.ts";
import type { Context } from "hono";
import { logError } from "./log.ts";
import { stripImageMetadata } from "./imageMeta.ts";

let cachedSecret: string | null = null;
export async function secret(): Promise<string> {
  const explicit = env("SIGNING_SECRET");
  if (explicit) return explicit;
  if (cachedSecret) return cachedSecret;
  await db
    .insert(appSecrets)
    .values({ name: "photo_signing", value: randomToken(32) })
    .onConflictDoNothing();
  const [row] = await db.select().from(appSecrets).where(eq(appSecrets.name, "photo_signing"));
  cachedSecret = row.value;
  return cachedSecret;
}
export async function signKeys(keys: (string | null)[]) {
  const s = await secret();
  return Promise.all(keys.filter((k): k is string => !!k).map((k) => signPath(s, k)));
}
export async function savePhoto(a: Actor, bytes: ArrayBuffer, ext: "jpg" | "png" | "webp") {
  const key = `p_${randomToken(18)}.${ext}`;
  await putPhoto(key, bytes);
  await db.insert(photoUploads).values({ key, ownerId: a.ownerId, uploadedBy: a.id });
  return key;
}

export async function ownedPhotoKeys(a: Actor, keys: unknown[]): Promise<string[]> {
  const strs = keys.filter((k): k is string => typeof k === "string");
  const candidates = strs.filter(isPhotoKey);
  const rows = candidates.length
    ? await db
        .select({ key: photoUploads.key })
        .from(photoUploads)
        .where(and(inArray(photoUploads.key, candidates), eq(photoUploads.ownerId, a.ownerId), eq(photoUploads.uploadedBy, a.id)))
    : [];
  const ok = new Set(rows.map((r) => r.key));
  return [...new Set(strs.filter((k) => ok.has(k)))];
}

export async function validPhotoKey(a: Actor, k: unknown): Promise<boolean> {
  return typeof k === "string" && (await ownedPhotoKeys(a, [k])).length === 1;
}

export const appOrigin = (c: { req: { url: string } }) => (env("APP_URL") ?? new URL(c.req.url).origin).replace(/\/+$/, "");

export const MAX_JSON_BYTES = 4 * 1024 * 1024;

export class BodyTooLargeError extends Error {
  constructor() {
    super("request body too large");
    this.name = "BodyTooLargeError";
  }
}

export async function body(c: Context): Promise<Record<string, unknown>> {
  const b = await cappedJson(c, MAX_JSON_BYTES);
  if (b === "too_large") throw new BodyTooLargeError();
  return b ?? {};
}

const enc = new TextEncoder();
type CodeKind = "unit" | "receipt" | "pay" | "payunit";

async function mac(kind: CodeKind, id: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(await secret()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`pos-code:${kind}:${id}`));
  return base64url(new Uint8Array(sig)).slice(0, 12);
}

export async function signedCode(kind: CodeKind, id: number): Promise<string> {
  return `${id.toString(36)}-${await mac(kind, id)}`;
}

export async function readCode(kind: CodeKind, code: string): Promise<number | null> {
  const m = /^([0-9a-z]{1,10})-([\w-]{12})$/.exec(code ?? "");
  if (!m) return null;
  const id = parseInt(m[1], 36);
  if (!Number.isSafeInteger(id) || id <= 0 || id > 2_147_483_647) return null;
  return (await safeEqual(m[2], await mac(kind, id))) ? id : null;
}

export async function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): Promise<boolean> {
  if (!key || !Number.isInteger(limit) || limit < 1 || windowMs < 1) return false;
  const bucket = String(Math.floor(now / windowMs));
  const [row] = await db
    .insert(rateLimits)
    .values({ key, bucket, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.bucket],
      set: { count: sql`${rateLimits.count} + 1`, updatedAt: new Date(now) },
    })
    .returning({ count: rateLimits.count });
  return !!row && row.count <= limit;
}

export async function pruneRateLimits(olderThan: Date): Promise<number> {
  const deleted = await db.delete(rateLimits).where(lt(rateLimits.updatedAt, olderThan)).returning({ key: rateLimits.key });
  return deleted.length;
}

export interface Upload {
  bytes: ArrayBuffer;
  mime: "image/jpeg" | "image/png" | "image/webp";
  ext: "jpg" | "png" | "webp";
}

const MAX_UPLOAD_BYTES = MAX_PHOTO_BYTES + 64 * 1024;
const PHOTO_TOO_LARGE = "That photo is too large (max 1.2 MB). Try a smaller photo or lower camera quality.";

export const isMultipart = (c: Context<Env>) => (c.req.header("content-type") ?? "").includes("multipart/form-data");

export async function readUpload(c: Context<Env>, a: Actor, limit = { key: `photos:${a.ownerId}`, perHour: 30 }): Promise<Upload | Response> {
  try {
    if (!(await rateLimit(limit.key, limit.perHour, 60 * 60_000))) return c.json({ error: "That's a lot of photos. Try again later." }, 429);
  } catch (e) {
    logError("photo rate limit unavailable", e);
    return c.json({ error: "Uploads are temporarily unavailable." }, 503);
  }
  if (Number(c.req.header("content-length") ?? 0) > MAX_UPLOAD_BYTES) return c.json({ error: PHOTO_TOO_LARGE }, 413);
  const form = await c.req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return c.json({ error: "Choose a photo to upload." }, 400);
  if (file.size > MAX_PHOTO_BYTES) return c.json({ error: PHOTO_TOO_LARGE }, 413);
  const bytes = await file.arrayBuffer();
  const actual = detectImageMime(bytes);
  const declared = file.type === "image/png" ? "image/png" : file.type === "image/webp" ? "image/webp" : file.type === "image/jpeg" ? "image/jpeg" : null;
  if (!declared || actual !== declared) return c.json({ error: "Use a genuine JPG, PNG or WebP photo." }, 415);
  const clean = stripImageMetadata(bytes, actual);
  if (!clean) return c.json({ error: "This photo file looks damaged. Take it again or choose another one." }, 415);
  const ext = actual === "image/png" ? "png" : actual === "image/webp" ? "webp" : "jpg";
  return { bytes: clean, mime: actual, ext };
}

export const privateJson = (c: Context, data: unknown) => c.json(data, 200, { "cache-control": "private, no-store" });

const clientIp = (h: Headers) => h.get("cf-connecting-ip") ?? h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";

export const rateIpOf = (h: Headers) => ipRateKey(clientIp(h));

export const rateIp = (c: Context) => rateIpOf(c.req.raw.headers);

export function ipRateKey(ip: string): string {
  const v = ip.trim().toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  if (mapped) return mapped[1];
  if (!v.includes(":")) return v.slice(0, 64);
  const parts = v.split("::");
  if (parts.length > 2) return v.slice(0, 64);
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const groups = parts.length === 2 ? [...head, ...Array<string>(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return v.slice(0, 64);
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

export async function cappedJson(c: Context, max: number): Promise<Record<string, unknown> | null | "too_large"> {
  const declared = Number(c.req.header("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return "too_large";
  const stream = c.req.raw.body;
  if (!stream) return null;
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) {
        await reader.cancel().catch(() => undefined);
        return "too_large";
      }
      parts.push(value);
    }
  } catch {
    return null;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    bytes.set(p, at);
    at += p.byteLength;
  }
  try {
    const v = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
