import { and, desc, eq, gt, like } from "drizzle-orm";
import type { Context, Hono } from "hono";
import { db, invites, profiles, sessions, users } from "../db/index.ts";
import {
  actorOf,
  currentSessionHash,
  endSession,
  rememberPassword,
  requireClientHeader,
  requirePassword,
  roles,
  startSession,
  type Env,
} from "../core/auth.ts";
import { env, cleanLine, cleanStr, fromBase64url, randomToken } from "../core/util.ts";
import { appOrigin, body, rateIp, rateLimit } from "../core/http.ts";
import { adminConfigured, authConfigured, recoveryToken, supabaseAnonKey, supabaseUrl, supabaseUser, type SupabaseUser } from "../core/supabase.ts";
import { announce } from "../domain/notifications.ts";
import { logActivity } from "../domain/data.ts";
import { MIN_PASSWORD } from "../../shared/validate.ts";
import { PIN_LIMIT } from "./invites.ts";
import { logError } from "../core/log.ts";

const AUTH_SUPABASE = "supabase:";

const DEVICE_ID_LEN = 16;
const DEVICE_ID = new RegExp(`^[0-9a-f]{${DEVICE_ID_LEN}}$`);

async function limited(c: Context, key: string, limit: number, windowMs: number) {
  try {
    if (await rateLimit(key, limit, windowMs)) return null;
    return c.json({ error: "Too many tries. Wait a few minutes and try again.", code: "over_request_rate_limit" }, 429);
  } catch (e) {
    logError("auth rate limit unavailable", e);
    return c.json({ error: "Sign-in isn't available right now. Try again in a few minutes.", code: "auth_unavailable" }, 503);
  }
}

const tokenOf = (b: Record<string, unknown>) => (typeof b.accessToken === "string" && b.accessToken.length < 8192 ? b.accessToken.trim() : "");

async function verified(c: Context, token: string): Promise<SupabaseUser | Response> {
  if (!authConfigured()) {
    logError("sign-in: Supabase Auth is not configured on this deployment");
    return c.json({ error: "Sign-in isn't available right now. Try again in a few minutes.", code: "auth_unavailable" }, 503);
  }
  if (!token) return c.json({ error: "Please sign in." }, 401);
  try {
    const u = await supabaseUser(token);
    if (!u) return c.json({ error: "Your session has expired. Please sign in again." }, 401);
    if (!u.emailConfirmed)
      return c.json({ error: "Your email isn't confirmed yet. Open the link we sent you, then sign in.", code: "email_not_confirmed" }, 403);
    return u;
  } catch (e) {
    logError("supabase auth check failed", e);
    return c.json({ error: "Sign-in isn't available right now. Try again in a few minutes.", code: "auth_unavailable" }, 503);
  }
}

const PASSWORD_FRESH_S = 5 * 60;

export function passwordJustTyped(token: string, now = Date.now()): boolean {
  try {
    const claims = JSON.parse(new TextDecoder().decode(fromBase64url(token.split(".")[1] ?? ""))) as { amr?: unknown };
    if (!Array.isArray(claims.amr)) return false;
    return claims.amr.some((m: { method?: unknown; timestamp?: unknown } | null) => {
      if (m?.method !== "password" || typeof m.timestamp !== "number") return false;
      const age = now / 1000 - m.timestamp;
      return age > -60 && age < PASSWORD_FRESH_S;
    });
  } catch {
    return false;
  }
}

async function openInvite(token: string): Promise<boolean> {
  if (!token) return false;
  const [inv] = await db
    .select({ claimedBy: invites.claimedBy, claimedAt: invites.claimedAt, expiresAt: invites.expiresAt, attempts: invites.attempts })
    .from(invites)
    .where(eq(invites.token, token))
    .limit(1);
  return !!inv && !inv.claimedBy && !inv.claimedAt && inv.expiresAt > new Date() && inv.attempts < PIN_LIMIT;
}

type Linked = { id: string; email: string; name: string } | { error: string; status: 403 | 409 };

async function linkAccount(authId: string, email: string, name: string, allowNew: boolean): Promise<Linked> {
  const [mine] = await db.select().from(users).where(eq(users.authId, authId)).limit(1);
  if (mine) {
    if (mine.email !== email) {
      const [clash] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (!clash) {
        await db.update(users).set({ email }).where(eq(users.id, mine.id));
        return { id: mine.id, email, name: mine.name };
      }
    }
    return { id: mine.id, email: mine.email, name: mine.name };
  }
  if (!allowNew)
    return {
      error: "New sign-ups are closed. Ask the owner for an invite.",
      status: 403,
    };
  const id = `u_${randomToken(16)}`;
  const finalName = name || email.split("@")[0];
  const created = await db.insert(users).values({ id, email, name: finalName, authId }).onConflictDoNothing().returning({ id: users.id });
  if (!created.length) return { error: "That email already has a pOS account. Sign in instead.", status: 409 };
  return { id, email, name: finalName };
}

function linkFailed(c: Context, linked: { error: string; status: 403 | 409 }) {
  return c.json({ error: linked.error, code: linked.status === 409 ? "user_exists" : "signup_disabled" }, linked.status);
}

export function registerAuthRoutes(api: Hono<Env>) {
  api.use("/auth/*", requireClientHeader);

  api.get("/auth/config", (c) => {
    return c.json({
      configured: authConfigured(),
      supabaseUrl: supabaseUrl() ?? "",
      supabaseAnonKey: supabaseAnonKey() ?? "",
      email: authConfigured(),
      signups: env("SIGNUPS") !== "closed",
      minPassword: MIN_PASSWORD,
    });
  });

  api.post("/auth/session", async (c) => {
    const stop = await limited(c, `session-ip:${rateIp(c)}`, 60, 15 * 60_000);
    if (stop) return stop;
    const b = await body(c);
    const sb = await verified(c, tokenOf(b));
    if (sb instanceof Response) return sb;
    const allowNew = env("SIGNUPS") !== "closed" || (await openInvite(cleanStr(b.invite, 64)));
    const linked = await linkAccount(`${AUTH_SUPABASE}${sb.id}`, sb.email, cleanLine(b.name, 80) || sb.name, allowNew);
    if ("error" in linked) return linkFailed(c, linked);
    await startSession(c, linked.id);
    return c.json({ ok: true, user: linked });
  });

  api.post("/auth/signout", async (c) => {
    await endSession(c);
    return c.json({ ok: true });
  });
}

export function registerAccountRoutes(api: Hono<Env>) {
  api.post("/account/password", async (c) => {
    const user = c.get("user");
    const b = await body(c);
    const stop = await limited(c, `password:${user.id}`, 10, 60 * 60_000);
    if (stop) return stop;
    const sb = await verified(c, tokenOf(b));
    if (sb instanceof Response) return sb;
    const [u] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);
    if (!u || u.authId !== `${AUTH_SUPABASE}${sb.id}`) return c.json({ error: "Sign in again, then try once more." }, 403);
    await db.batch([db.update(users).set({ passwordChangedAt: new Date() }).where(eq(users.id, u.id)), db.delete(sessions).where(eq(sessions.userId, u.id))]);
    await startSession(c, u.id);
    return c.json({ ok: true });
  });

  api.post("/account/confirm", async (c) => {
    const user = c.get("user");
    const stop = await limited(c, `confirm:${user.id}`, 20, 15 * 60_000);
    if (stop) return stop;
    const token = tokenOf(await body(c));
    const sb = await verified(c, token);
    if (sb instanceof Response) return sb;
    const [u] = await db.select({ authId: users.authId }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!u || u.authId !== `${AUTH_SUPABASE}${sb.id}` || !passwordJustTyped(token))
      return c.json({ error: "Enter your password again.", code: "invalid_credentials" }, 403);
    await rememberPassword(c);
    return c.json({ ok: true });
  });

  api.post("/account/signout-all", async (c) => {
    await db.delete(sessions).where(eq(sessions.userId, c.get("user").id));
    await endSession(c);
    return c.json({ ok: true });
  });

  api.get("/account/sessions", async (c) => {
    const mine = await currentSessionHash(c);
    const rows = await db
      .select({
        tokenHash: sessions.tokenHash,
        createdAt: sessions.createdAt,
        seenAt: sessions.seenAt,
        userAgent: sessions.userAgent,
        location: sessions.location,
      })
      .from(sessions)
      .where(and(eq(sessions.userId, c.get("user").id), gt(sessions.expiresAt, new Date())))
      .orderBy(desc(sessions.seenAt))
      .limit(50);
    const list = rows.map((r) => ({
      id: r.tokenHash.slice(0, DEVICE_ID_LEN),
      current: r.tokenHash === mine,
      userAgent: r.userAgent,
      location: r.location,
      createdAt: r.createdAt,
      seenAt: r.seenAt,
    }));
    list.sort((a, b) => Number(b.current) - Number(a.current));
    return c.json(list);
  });

  api.delete("/account/sessions/:id", async (c) => {
    const id = c.req.param("id");
    if (!DEVICE_ID.test(id)) return c.json({ error: "Device not found." }, 404);
    if ((await currentSessionHash(c))?.startsWith(id)) return c.json({ error: "That's this device. Use Sign out instead." }, 400);
    const gone = await db
      .delete(sessions)
      .where(and(eq(sessions.userId, c.get("user").id), like(sessions.tokenHash, `${id}%`)))
      .returning({ tokenHash: sessions.tokenHash });
    if (!gone.length) return c.json({ error: "Device not found." }, 404);
    return c.json({ ok: true });
  });

  api.post("/members/:id/reset-link", roles("owner"), requirePassword, async (c) => {
    const a = actorOf(c);
    const id = c.req.param("id");
    const [p] = await db.select().from(profiles).where(eq(profiles.id, id)).limit(1);
    if (!p || p.ownerId !== a.ownerId || p.id === a.id || p.deletedAt) return c.json({ error: "Person not found." }, 404);
    const stop = await limited(c, `reset-link:${a.ownerId}`, 20, 60 * 60_000);
    if (stop) return stop;
    if (!adminConfigured()) {
      logError("reset links: the Supabase service role key is not set on this deployment");
      return c.json({ error: "Reset links aren't available on this deployment yet.", code: "reset_links_unavailable" }, 501);
    }
    const [u] = await db.select({ email: users.email }).from(users).where(eq(users.id, p.id)).limit(1);
    let token: string | null = null;
    try {
      token = u ? await recoveryToken(u.email) : null;
    } catch (e) {
      logError("reset links: Supabase generate_link failed", e);
      return c.json({ error: "Couldn't make a reset link right now. Try again in a few minutes.", code: "auth_unavailable" }, 503);
    }
    if (!token) return c.json({ error: "This person doesn't have a sign-in account yet." }, 404);
    await logActivity(a.id, "create", "reset_link", p.id);
    await announce([
      {
        ownerId: a.ownerId,
        recipientId: p.id,
        kind: "reset_link",
        title: `${a.name} made a password reset link for you`,
        body: "Whoever opens it can sign in as you, once, within the hour. If you didn't ask for it, talk to them.",
        url: "/settings",
        entity: "profile",
        entityId: p.id,
        dedupe: `reset_link:${Date.now()}`,
      },
    ]);
    return c.json({
      url: `${appOrigin(c)}/?reset=${encodeURIComponent(token)}`,
      name: p.fullName,
    });
  });
}
