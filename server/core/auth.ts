import { and, eq, gt, gte } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { db, profiles, sessions, tenants, users } from "../db/index.ts";
import { secret } from "./http.ts";
import { hmacText, locationLabel, type RequestGeo, safeEqual, sha256, randomToken } from "./util.ts";

interface IdentityUser {
  id: string;
  email: string;
  name: string;
}

export type Env = { Variables: { user: IdentityUser; actor: Actor | null } };

const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 86_400_000;
const MAX_SESSION_MS = 90 * 86_400_000;
const SLIDE_MS = 60 * 60_000;
const SECURE_COOKIE = "__Host-pos_session";
const DEV_COOKIE = "pos_session";
const SECURE_CONFIRM_COOKIE = "__Host-pos_confirm";
const DEV_CONFIRM_COOKIE = "pos_confirm";
const CONFIRM_MS = 5 * 60_000;

const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https";

function readToken(c: Context): string | null {
  if (isHttps(c)) return getCookie(c, SECURE_COOKIE) ?? null;
  const h = c.req.header("authorization");
  if (h?.startsWith("Bearer ")) return h.slice(7).trim() || null;
  return getCookie(c, DEV_COOKIE) ?? null;
}

export async function currentSessionHash(c: Context): Promise<string | null> {
  const token = readToken(c);
  return token ? sha256(token) : null;
}

const requestGeo = (c: Context): RequestGeo => {
  const dec = (v: string | undefined) => {
    if (!v) return undefined;
    try {
      return decodeURIComponent(v);
    } catch {
      return v;
    }
  };
  return {
    city: dec(c.req.header("x-pos-geo-city")),
    region: dec(c.req.header("x-pos-geo-region")),
    country: c.req.header("x-pos-geo-country"),
  };
};

export async function startSession(c: Context, userId: string): Promise<string> {
  const token = randomToken(32);
  const now = Date.now();
  await db.batch([
    db.insert(sessions).values({
      tokenHash: await sha256(token),
      userId,
      expiresAt: new Date(now + SESSION_MS),
      seenAt: new Date(now),
      userAgent: (c.req.header("user-agent") ?? "").slice(0, 200),
      location: locationLabel(requestGeo(c)),
    }),
    db
      .update(users)
      .set({ lastSignInAt: new Date(now) })
      .where(eq(users.id, userId)),
  ]);
  const secure = isHttps(c);
  if (secure) {
    setCookie(c, SECURE_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_MS / 1000,
    });
  } else {
    setCookie(c, DEV_COOKIE, token, {
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_MS / 1000,
    });
  }
  return token;
}

const confirmText = (sessionHash: string, until: number) => `pos-confirm:${sessionHash}:${until}`;

export async function rememberPassword(c: Context): Promise<void> {
  const session = await currentSessionHash(c);
  if (!session) return;
  const until = Date.now() + CONFIRM_MS;
  const secure = isHttps(c);
  setCookie(c, secure ? SECURE_CONFIRM_COOKIE : DEV_CONFIRM_COOKIE, `${until}.${await hmacText(await secret(), confirmText(session, until))}`, {
    httpOnly: true,
    secure,
    sameSite: "Strict",
    path: "/",
    maxAge: CONFIRM_MS / 1000,
  });
}

export async function passwordRecent(c: Context): Promise<boolean> {
  const m = /^(\d{13})\.([\w-]{43})$/.exec(getCookie(c, isHttps(c) ? SECURE_CONFIRM_COOKIE : DEV_CONFIRM_COOKIE) ?? "");
  if (!m) return false;
  const until = Number(m[1]);
  if (until <= Date.now()) return false;
  const session = await currentSessionHash(c);
  return !!session && safeEqual(m[2], await hmacText(await secret(), confirmText(session, until)));
}

export const passwordNeeded = (c: Context) => c.json({ error: "Enter your password to continue.", code: "password_needed" }, 403);

export const requirePassword: MiddlewareHandler<Env> = async (c, next) => {
  if (!(await passwordRecent(c))) return passwordNeeded(c);
  await next();
};

export async function endSession(c: Context) {
  const token = readToken(c);
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, await sha256(token)));
  if (isHttps(c)) {
    deleteCookie(c, SECURE_COOKIE, { path: "/", secure: true, sameSite: "Lax" });
    deleteCookie(c, SECURE_CONFIRM_COOKIE, { path: "/", secure: true, sameSite: "Strict" });
  } else {
    deleteCookie(c, DEV_COOKIE, { path: "/" });
    deleteCookie(c, DEV_CONFIRM_COOKIE, { path: "/" });
  }
}

interface SessionRow {
  user: IdentityUser;
  profile: { role: string; ownerId: string; fullName: string } | null;
}

async function sessionUser(token: string): Promise<SessionRow | null> {
  const hash = await sha256(token);
  const now = Date.now();
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      seenAt: sessions.seenAt,
      startedAt: sessions.createdAt,
      role: profiles.role,
      ownerId: profiles.ownerId,
      fullName: profiles.fullName,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .leftJoin(profiles, eq(profiles.id, users.id))
    .where(
      and(
        eq(sessions.tokenHash, hash),
        gt(sessions.expiresAt, new Date(now)),
        gt(sessions.createdAt, new Date(now - MAX_SESSION_MS)),
        gte(sessions.createdAt, users.passwordChangedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  if (now - row.seenAt.getTime() > SLIDE_MS) {
    await db
      .update(sessions)
      .set({ seenAt: new Date(now), expiresAt: new Date(Math.min(now + SESSION_MS, row.startedAt.getTime() + MAX_SESSION_MS)) })
      .where(eq(sessions.tokenHash, hash));
  }
  return {
    user: { id: row.id, email: row.email, name: row.name },
    profile: row.role && row.ownerId ? { role: row.role, ownerId: row.ownerId, fullName: row.fullName ?? "" } : null,
  };
}

async function loadActor({ user, profile: p }: SessionRow): Promise<Actor | null> {
  if (!p) return null;
  let tenantIds: number[] = [];
  if (p.role === "tenant") {
    const rows = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.userId, user.id));
    tenantIds = rows.map((r) => r.id);
  }
  return {
    id: user.id,
    role: p.role as Role,
    ownerId: p.ownerId,
    name: p.fullName || user.email,
    tenantIds,
  };
}

const missingClientHeader = (c: Context) => c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("x-pos-client") !== "1";

export const requireClientHeader: MiddlewareHandler = async (c, next) => {
  if (missingClientHeader(c)) return c.json({ error: "Missing client header." }, 403);
  await next();
};

export const requireUser: MiddlewareHandler<Env> = async (c, next) => {
  if (missingClientHeader(c)) return c.json({ error: "Missing client header." }, 403);
  const token = readToken(c);
  if (!token) return c.json({ error: "Please sign in." }, 401);
  const session = await sessionUser(token);
  if (!session) return c.json({ error: "Your session has expired. Please sign in again." }, 401);
  c.set("user", session.user);
  c.set("actor", await loadActor(session));
  await next();
};

export function roles(...allowed: Role[]): MiddlewareHandler<Env> {
  return async (c, next) => {
    const actor = c.get("actor");
    if (!actor) return c.json({ error: "Finish setting up your account first." }, 403);
    if (!allowed.includes(actor.role)) return c.json({ error: "You don't have access to this." }, 403);
    await next();
  };
}

export function actorOf(c: Context<Env>): Actor {
  const a = c.get("actor");
  if (!a) throw new Error("actor missing");
  return a;
}

export type Role = "owner" | "staff" | "tenant";
export interface Actor {
  id: string;
  role: Role;
  ownerId: string;
  name: string;
  tenantIds: number[];
}

export function canReadLedger(actor: Actor, rec: { ownerId: string; tenantId: number }): boolean {
  if (actor.ownerId !== rec.ownerId) return false;
  if (actor.role === "owner") return true;
  if (actor.role === "tenant") return actor.tenantIds.includes(rec.tenantId);
  return false;
}

export function canReadTenant(actor: Actor, rec: { ownerId: string; tenantId: number }): boolean {
  if (actor.ownerId !== rec.ownerId) return false;
  if (actor.role === "owner" || actor.role === "staff") return true;
  return actor.tenantIds.includes(rec.tenantId);
}

export const canUpdateRequestStatus = (a: Actor) => a.role === "owner" || a.role === "staff";
export const canManage = (a: Actor) => a.role === "owner";
export const canViewUnits = (a: Actor) => a.role === "owner" || a.role === "staff";
export const canLogExpense = (a: Actor) => a.role === "owner" || a.role === "staff";
