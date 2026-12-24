import type { Context, Hono } from "hono";
import { and, count, eq, gt, inArray, desc, isNull, lt, max, sql } from "drizzle-orm";
import { db, profiles, properties, units, tenants, tenancies, invites, sessions, users } from "../db/index.ts";
import { rateIp, rateLimit, body, secret } from "../core/http.ts";
import { actorOf, roles, type Env } from "../core/auth.ts";
import { logActivity, ownerProfile } from "../domain/data.ts";
import { cleanInt, cleanStr, hashPin, oneOf, randomPin, randomToken, verifyPin, idParam } from "../core/util.ts";
import { logError } from "../core/log.ts";

export const PIN_LIMIT = 5;

const LOCKED = "Too many wrong PINs. Ask for a new invite.";

type PinRefusal = { ok: false; status: 400 | 429; error: string; code: "pin_wrong" | "pin_locked"; left?: number };

export const pinRefusalBody = (r: PinRefusal) => ({ error: r.error, code: r.code, ...(r.left ? { left: r.left } : {}) });

export async function tryPin(inv: typeof invites.$inferSelect, pin: string): Promise<{ ok: true } | PinRefusal> {
  const [row] = await db
    .update(invites)
    .set({ attempts: sql`${invites.attempts} + 1` })
    .where(and(eq(invites.id, inv.id), lt(invites.attempts, PIN_LIMIT)))
    .returning({ attempts: invites.attempts });
  if (!row || row.attempts > PIN_LIMIT) return { ok: false, status: 429, error: LOCKED, code: "pin_locked" };
  if (await verifyPin(pin, inv.pinHash, await secret())) {
    await db
      .update(invites)
      .set({ attempts: sql`greatest(0, ${invites.attempts} - 1)` })
      .where(eq(invites.id, inv.id));
    return { ok: true };
  }
  const left = PIN_LIMIT - row.attempts;
  return left > 0
    ? { ok: false, status: 400, error: `That PIN is incorrect. ${left} ${left === 1 ? "try" : "tries"} left.`, code: "pin_wrong", left }
    : { ok: false, status: 400, error: LOCKED, code: "pin_locked" };
}

async function invitePlaces(unitIds: (number | null)[]) {
  const ids = [...new Set(unitIds.filter((u): u is number => u != null))];
  const out = new Map<number, { unitLabel: string; propertyName: string }>();
  if (!ids.length) return out;
  const rows = await db
    .select({ id: units.id, label: units.label, propertyName: properties.name })
    .from(units)
    .innerJoin(properties, eq(properties.id, units.propertyId))
    .where(inArray(units.id, ids));
  for (const r of rows) out.set(r.id, { unitLabel: r.label, propertyName: r.propertyName });
  return out;
}

const INVITE_LOOKUPS_PER_HOUR = 120;

async function tooManyLookups(c: Context) {
  try {
    if (await rateLimit(`invite-ip:${rateIp(c)}`, INVITE_LOOKUPS_PER_HOUR, 60 * 60_000)) return null;
    return c.json({ error: "Too many tries. Wait a while and try again.", code: "over_request_rate_limit" }, 429);
  } catch (e) {
    logError("invite lookup rate limit unavailable", e);
    return null;
  }
}

export function registerPublicInviteRoutes(api: Hono<Env>) {
  api.get("/invites/:token/info", async (c) => {
    const stop = await tooManyLookups(c);
    if (stop) return stop;
    const [inv] = await db
      .select()
      .from(invites)
      .where(eq(invites.token, c.req.param("token")))
      .limit(1);
    if (!inv) return c.json({ error: "This invite link isn't valid.", code: "invite_invalid" }, 404);
    const owner = await ownerProfile(inv.ownerId);
    let unitLabel = "";
    let propertyName = "";
    if (inv.unitId) {
      const [u] = await db.select().from(units).where(eq(units.id, inv.unitId));
      if (u) {
        unitLabel = u.label;
        const [p] = await db.select().from(properties).where(eq(properties.id, u.propertyId));
        propertyName = p?.name ?? "";
      }
    }
    const state = inv.claimedBy || inv.claimedAt ? "claimed" : inv.expiresAt < new Date() ? "expired" : inv.attempts >= PIN_LIMIT ? "locked" : "valid";
    return c.json({
      role: inv.role,
      name: inv.name,
      ownerName: owner?.fullName ?? "",
      unitLabel,
      propertyName,
      state,
    });
  });

  api.post("/invites/:token/check", async (c) => {
    const stop = await tooManyLookups(c);
    if (stop) return stop;
    const b = await body(c);
    const [inv] = await db
      .select()
      .from(invites)
      .where(eq(invites.token, c.req.param("token")))
      .limit(1);
    if (!inv) return c.json({ error: "This invite link isn't valid.", code: "invite_invalid" }, 404);
    if (inv.claimedBy || inv.claimedAt) return c.json({ error: "This invite has already been used.", code: "invite_used" }, 410);
    if (inv.expiresAt < new Date()) return c.json({ error: "This invite has expired. Ask for a new one.", code: "invite_expired" }, 410);
    try {
      if (!(await rateLimit(`invite-pin:${inv.id}`, 10, 15 * 60_000)))
        return c.json({ error: "Too many PIN attempts. Wait a few minutes and try again.", code: "over_request_rate_limit" }, 429);
    } catch (e) {
      logError("invite PIN rate limit unavailable", e);
      return c.json({ error: "Sign-in checks are temporarily unavailable.", code: "auth_unavailable" }, 503);
    }
    const r = await tryPin(inv, cleanStr(b.pin, 12));
    if (!r.ok) return c.json(pinRefusalBody(r), r.status);
    return c.json({ ok: true });
  });
}

export function registerInviteRoutes(api: Hono<Env>) {
  api.get("/invites", roles("owner"), async (c) => {
    const a = actorOf(c);
    const rows = await db.select().from(invites).where(eq(invites.ownerId, a.ownerId)).orderBy(desc(invites.createdAt)).limit(50);
    const people = await db
      .select({
        id: profiles.id,
        role: profiles.role,
        fullName: profiles.fullName,
        email: profiles.email,
        lastSignInAt: users.lastSignInAt,
      })
      .from(profiles)
      .leftJoin(users, eq(users.id, profiles.id))
      .where(and(eq(profiles.ownerId, a.ownerId), isNull(profiles.deletedAt)));
    const activity = await db
      .select({
        userId: sessions.userId,
        seenAt: max(sessions.seenAt),
        devices: count(),
      })
      .from(sessions)
      .innerJoin(profiles, eq(profiles.id, sessions.userId))
      .where(and(eq(profiles.ownerId, a.ownerId), gt(sessions.expiresAt, new Date())))
      .groupBy(sessions.userId);
    const live = new Map(activity.map((r) => [r.userId, r]));
    const latest = (...ds: (Date | null | undefined)[]) => ds.reduce<Date | null>((m, d) => (d && (!m || d > m) ? d : m), null);
    const places = await invitePlaces(rows.map((i) => i.unitId));
    return c.json({
      invites: rows.map((i) => ({
        id: i.id,
        role: i.role,
        name: i.name,
        token: i.token,
        expiresAt: i.expiresAt,
        createdAt: i.createdAt,
        unitLabel: (i.unitId && places.get(i.unitId)?.unitLabel) || "",
        propertyName: (i.unitId && places.get(i.unitId)?.propertyName) || "",
        state: i.claimedBy || i.claimedAt ? "claimed" : i.expiresAt < new Date() ? "expired" : i.attempts >= PIN_LIMIT ? "locked" : "valid",
      })),
      people: people
        .filter((p) => p.id !== a.id)
        .map((p) => {
          const l = live.get(p.id);
          return {
            id: p.id,
            role: p.role,
            fullName: p.fullName,
            email: p.email,
            lastActiveAt: latest(p.lastSignInAt, l?.seenAt),
            devices: l?.devices ?? 0,
          };
        }),
    });
  });

  api.post("/invites", roles("owner"), async (c) => {
    const a = actorOf(c);
    try {
      if (!(await rateLimit(`invites:${a.ownerId}`, 20, 60 * 60_000))) return c.json({ error: "Too many invites. Try again later." }, 429);
    } catch (e) {
      logError("invite creation rate limit unavailable", e);
      return c.json({ error: "Invites are temporarily unavailable." }, 503);
    }
    const b = await body(c);
    const role = oneOf(b.role, ["staff", "tenant"] as const);
    if (!role) return c.json({ error: "Choose who you're inviting." }, 400);
    let tenantId: number | null = null;
    let unitId: number | null = null;
    let name = cleanStr(b.name, 80);
    if (role === "tenant") {
      const reqTenantId = cleanInt(b.tenantId, 1);
      if (!reqTenantId) return c.json({ error: "Choose a tenant." }, 400);
      const [t] = await db
        .select()
        .from(tenants)
        .where(and(eq(tenants.id, reqTenantId), eq(tenants.ownerId, a.ownerId)));
      if (!t) return c.json({ error: "Choose a tenant." }, 400);
      if (t.userId) return c.json({ error: `${t.fullName} has already joined.` }, 409);
      tenantId = t.id;
      name = t.fullName;
      const [tn] = await db
        .select()
        .from(tenancies)
        .where(and(eq(tenancies.tenantId, t.id), eq(tenancies.status, "active")));
      unitId = tn?.unitId ?? null;
    } else if (!name) return c.json({ error: "Enter the staff member's name." }, 400);
    const pin = randomPin();
    const token = randomToken();
    const [inv] = await db
      .insert(invites)
      .values({
        ownerId: a.ownerId,
        role,
        unitId,
        tenantId,
        name,
        token,
        pinHash: await hashPin(pin, await secret()),
        expiresAt: new Date(Date.now() + 7 * 86400000),
      })
      .returning();
    await logActivity(a.id, "create", "invite", inv.id);
    const place = (await invitePlaces([unitId])).get(unitId ?? 0);
    return c.json({
      id: inv.id,
      token,
      pin,
      role,
      name,
      expiresAt: inv.expiresAt,
      unitLabel: place?.unitLabel ?? "",
      propertyName: place?.propertyName ?? "",
    });
  });

  api.post("/invites/:id/renew", roles("owner"), async (c) => {
    const a = actorOf(c);
    try {
      if (!(await rateLimit(`invites:${a.ownerId}`, 20, 60 * 60_000))) return c.json({ error: "Too many invites. Try again later." }, 429);
    } catch (e) {
      logError("invite renewal rate limit unavailable", e);
      return c.json({ error: "Invites are temporarily unavailable." }, 503);
    }
    const id = idParam(c.req.param("id"));
    if (!id) return c.json({ error: "Invite not found." }, 404);
    const [inv] = await db
      .select()
      .from(invites)
      .where(and(eq(invites.id, id), eq(invites.ownerId, a.ownerId)));
    if (!inv) return c.json({ error: "Invite not found." }, 404);
    if (inv.claimedBy || inv.claimedAt) return c.json({ error: "This invite has already been used." }, 409);
    if (inv.tenantId) {
      const [t] = await db.select().from(tenants).where(eq(tenants.id, inv.tenantId));
      if (t?.userId) return c.json({ error: `${t.fullName} has already joined.` }, 409);
    }
    const pin = randomPin();
    const expiresAt = new Date(Date.now() + 7 * 86400000);
    const updated = await db
      .update(invites)
      .set({ pinHash: await hashPin(pin, await secret()), attempts: 0, expiresAt })
      .where(and(eq(invites.id, inv.id), isNull(invites.claimedAt), isNull(invites.claimedBy)))
      .returning({ id: invites.id });
    if (!updated.length) return c.json({ error: "This invite has already been used." }, 409);
    await logActivity(a.id, "renew", "invite", inv.id);
    const place = (await invitePlaces([inv.unitId])).get(inv.unitId ?? 0);
    return c.json({
      id: inv.id,
      token: inv.token,
      pin,
      role: inv.role,
      name: inv.name,
      expiresAt,
      unitLabel: place?.unitLabel ?? "",
      propertyName: place?.propertyName ?? "",
    });
  });

  api.delete("/invites/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const id = idParam(c.req.param("id"));
    if (!id) return c.json({ error: "Invite not found." }, 404);
    await db.delete(invites).where(and(eq(invites.id, id), eq(invites.ownerId, a.ownerId), isNull(invites.claimedAt)));
    return c.json({ ok: true });
  });
}
