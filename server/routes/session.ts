import type { Hono } from "hono";
import { and, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { db, profiles, properties, units, tenants, tenancies, invites, maintenanceRequests, requestComments, transaction } from "../db/index.ts";
import { rateLimit, body, savePhoto, secret, readUpload } from "../core/http.ts";
import { actorOf, passwordNeeded, passwordRecent, roles, type Env } from "../core/auth.ts";
import { logActivity, ownerProfile } from "../domain/data.ts";
import { announce } from "../domain/notifications.ts";
import { seedWorkspace } from "../domain/seed.ts";
import { normalizePhone, normalizeUpiId } from "../../shared/validate.ts";
import { cleanStr, signPath, cleanLine, startOfDayIST } from "../core/util.ts";
import { pinRefusalBody, tryPin } from "./invites.ts";
import { logError } from "../core/log.ts";

class TenantTaken extends Error {}

async function adoptNamedRequests(userId: string, tenantId: number) {
  const [t] = await db.select({ fullName: tenants.fullName }).from(tenants).where(eq(tenants.id, tenantId));
  if (!t?.fullName) return;
  const homes = await db.select({ unitId: tenancies.unitId, startDate: tenancies.startDate }).from(tenancies).where(eq(tenancies.tenantId, tenantId));
  if (!homes.length) return;
  const during = homes.map((h) => and(eq(maintenanceRequests.unitId, h.unitId), gte(maintenanceRequests.createdAt, startOfDayIST(h.startDate))));
  const reqIds = (
    await db
      .select({ id: maintenanceRequests.id })
      .from(maintenanceRequests)
      .where(or(...during))
  ).map((r) => r.id);
  if (!reqIds.length) return;
  await db.batch([
    db
      .update(maintenanceRequests)
      .set({ raisedBy: userId })
      .where(and(inArray(maintenanceRequests.id, reqIds), isNull(maintenanceRequests.raisedBy), eq(maintenanceRequests.raisedByName, t.fullName))),
    db
      .update(requestComments)
      .set({ authorId: userId })
      .where(and(inArray(requestComments.requestId, reqIds), isNull(requestComments.authorId), eq(requestComments.authorName, t.fullName))),
  ]);
}

export function registerSessionRoutes(api: Hono<Env>) {
  api.get("/me", async (c) => {
    const user = c.get("user");
    const actor = c.get("actor");
    if (!actor) return c.json({ user, profile: null });
    const [p] = await db.select().from(profiles).where(eq(profiles.id, actor.id));
    const owner = actor.role === "owner" ? p : await ownerProfile(actor.ownerId);
    return c.json({
      user,
      profile: {
        id: p.id,
        role: p.role,
        fullName: p.fullName,
        phone: p.phone,
        email: p.email || user.email,
        upiId: p.upiId,
        locale: p.locale === "hi" ? "hi" : "en",
      },
      ownerName: owner?.fullName ?? "",
    });
  });

  api.post("/onboard", async (c) => {
    const user = c.get("user");
    if (c.get("actor")) return c.json({ error: "Your account is already set up." }, 409);
    const b = await body(c);
    const fullName = cleanLine(b.fullName, 80);
    if (!fullName) return c.json({ error: "Enter your name." }, 400);
    const phone = normalizePhone(b.phone);
    if (!phone.ok) return c.json({ error: phone.error }, 400);
    const upiId = normalizeUpiId(b.upiId);
    if (!upiId.ok) return c.json({ error: upiId.error }, 400);
    const created = await db
      .insert(profiles)
      .values({
        id: user.id,
        role: "owner",
        ownerId: user.id,
        fullName,
        email: user.email,
        phone: phone.value,
        upiId: upiId.value,
      })
      .onConflictDoNothing()
      .returning({ id: profiles.id });
    if (!created.length) return c.json({ error: "Your account is already set up." }, 409);
    let seeded = false;
    if (b.seed === true) {
      try {
        await transaction(() => seedWorkspace(user.id, fullName));
        seeded = true;
      } catch (e) {
        logError("demo data failed", e);
      }
    }
    await logActivity(user.id, "onboard", "profile", user.id);
    return c.json({ ok: true, seeded: b.seed === true ? seeded : undefined });
  });

  api.post("/invites/:token/claim", async (c) => {
    const user = c.get("user");
    const b = await body(c);
    const pin = cleanStr(b.pin, 12);
    const [inv] = await db
      .select()
      .from(invites)
      .where(eq(invites.token, c.req.param("token")))
      .limit(1);
    if (!inv) return c.json({ error: "This invite link isn't valid.", code: "invite_invalid" }, 404);
    if (inv.claimedBy || inv.claimedAt) return c.json({ error: "This invite has already been used.", code: "invite_used" }, 410);
    if (inv.expiresAt < new Date()) return c.json({ error: "This invite has expired. Ask for a new one.", code: "invite_expired" }, 410);
    const existing = c.get("actor");
    if (existing && !(existing.role === "tenant" && inv.role === "tenant" && existing.ownerId === inv.ownerId)) {
      return c.json(
        {
          error: "This account is already set up. Sign in with a different email to accept this invite.",
          code: "account_in_use",
        },
        409,
      );
    }
    let tenantId = inv.tenantId;
    if (inv.role === "tenant" && !tenantId && inv.unitId) {
      const [tn] = await db
        .select({ tenantId: tenancies.tenantId })
        .from(tenancies)
        .innerJoin(units, eq(tenancies.unitId, units.id))
        .innerJoin(properties, eq(units.propertyId, properties.id))
        .where(and(eq(tenancies.unitId, inv.unitId), eq(tenancies.status, "active"), eq(properties.ownerId, inv.ownerId)))
        .limit(1);
      tenantId = tn?.tenantId ?? null;
    }
    if (inv.role === "tenant" && !tenantId) return c.json({ error: "No tenant record is linked to this invite.", code: "invite_unlinked" }, 400);
    if (tenantId) {
      const [t] = await db.select({ userId: tenants.userId, ownerId: tenants.ownerId }).from(tenants).where(eq(tenants.id, tenantId));
      if (!t || t.ownerId !== inv.ownerId) return c.json({ error: "No tenant record is linked to this invite.", code: "invite_unlinked" }, 400);
      if (t.userId && t.userId !== user.id) return c.json({ error: "This tenant has already joined. Ask the owner for help.", code: "tenant_joined" }, 409);
    }
    try {
      if (!(await rateLimit(`invite-claim:${inv.id}`, 10, 15 * 60_000)))
        return c.json({ error: "Too many attempts. Wait a few minutes and try again.", code: "over_request_rate_limit" }, 429);
    } catch (e) {
      logError("invite claim rate limit unavailable", e);
      return c.json({ error: "Joining is temporarily unavailable.", code: "auth_unavailable" }, 503);
    }
    const r = await tryPin(inv, pin);
    if (!r.ok) return c.json(pinRefusalBody(r), r.status);

    const claimed = await db
      .update(invites)
      .set({ claimedBy: null, claimedAt: new Date() })
      .where(and(eq(invites.id, inv.id), isNull(invites.claimedAt)))
      .returning();
    if (!claimed.length) return c.json({ error: "This invite has already been used.", code: "invite_used" }, 410);

    const fullName = cleanStr(b.fullName, 80) || inv.name || user.name || user.email;
    const linkTo = tenantId;
    try {
      await transaction(async () => {
        if (!existing) {
          await db.insert(profiles).values({
            id: user.id,
            role: inv.role,
            ownerId: inv.ownerId,
            fullName,
            email: user.email,
          });
        }
        if (linkTo) {
          const linked = await db
            .update(tenants)
            .set({ userId: user.id })
            .where(and(eq(tenants.id, linkTo), or(isNull(tenants.userId), eq(tenants.userId, user.id))))
            .returning({ id: tenants.id });
          if (!linked.length) throw new TenantTaken();
        }
      });
    } catch (err) {
      await db
        .update(invites)
        .set({ claimedAt: null })
        .where(and(eq(invites.id, inv.id), isNull(invites.claimedBy)));
      if (err instanceof TenantTaken) return c.json({ error: "This tenant has already joined. Ask the owner for help.", code: "tenant_joined" }, 409);
      throw err;
    }
    await db.update(invites).set({ claimedBy: user.id }).where(eq(invites.id, inv.id));
    if (tenantId) {
      try {
        await adoptNamedRequests(user.id, tenantId);
      } catch (e) {
        logError("linking earlier requests to the new tenant account failed", e);
      }
    }
    await logActivity(user.id, "claim_invite", "invite", inv.id);
    return c.json({ ok: true, role: inv.role });
  });

  api.patch("/profile", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const patch: Partial<typeof profiles.$inferInsert> = {};
    if (typeof b.fullName === "string" && cleanLine(b.fullName)) patch.fullName = cleanLine(b.fullName, 80);
    if (typeof b.phone === "string") {
      const phone = normalizePhone(b.phone);
      if (!phone.ok) return c.json({ error: phone.error }, 400);
      patch.phone = phone.value;
    }
    if (typeof b.upiId === "string" && a.role === "owner") {
      const upiId = normalizeUpiId(b.upiId);
      if (!upiId.ok) return c.json({ error: upiId.error }, 400);
      const [now] = await db.select({ upiId: profiles.upiId }).from(profiles).where(eq(profiles.id, a.id));
      if (upiId.value !== now?.upiId) {
        if (!(await passwordRecent(c))) return passwordNeeded(c);
        patch.upiId = upiId.value;
      }
    }
    if (b.locale === "en" || b.locale === "hi") patch.locale = b.locale;
    if (Object.keys(patch).length) await db.update(profiles).set(patch).where(eq(profiles.id, a.id));
    if (patch.upiId !== undefined) {
      await logActivity(a.id, "update", "upi_id");
      await announce([
        {
          ownerId: a.ownerId,
          recipientId: a.id,
          kind: "upi_changed",
          title: patch.upiId ? "Your UPI ID was changed" : "Your UPI ID was removed",
          body: `${patch.upiId ? `Tenants now pay rent to ${patch.upiId}.` : "Tenants can't pay by UPI in the app until you add one."} If this wasn't you, change your password now.`,
          url: "/settings",
          entity: "profile",
          entityId: a.id,
          dedupe: `upi_changed:${Date.now()}`,
        },
      ]);
    }
    return c.json({ ok: true });
  });

  api.post("/photos", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    const up = await readUpload(c, a);
    if (up instanceof Response) return up;
    const key = await savePhoto(a, up.bytes, up.ext);
    return c.json({ key, url: await signPath(await secret(), key) });
  });
}
