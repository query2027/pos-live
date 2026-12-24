import type { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { db, peoplePhotos, tenants } from "../db/index.ts";
import { actorOf, roles, type Actor, type Env } from "../core/auth.ts";
import { readUpload, savePhoto, secret } from "../core/http.ts";
import { signPath } from "../core/util.ts";
import { logActivity } from "../domain/data.ts";
import { dropPhotoFile, listPhotos, NO_PHOTOS } from "../domain/people.ts";
import { logError } from "../core/log.ts";

type Target = { id: string; profileId: string | null; tenantId: number | null };

async function targetOf(a: Actor, tenant: string | undefined): Promise<Target | null> {
  if (tenant === undefined) return { id: `u:${a.id}`, profileId: a.id, tenantId: null };
  const tenantId = Number(tenant);
  if (a.role !== "owner" || !Number.isInteger(tenantId) || tenantId <= 0) return null;
  const [row] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), eq(tenants.ownerId, a.ownerId)));
  return row ? { id: `t:${row.id}`, profileId: null, tenantId: row.id } : null;
}

export function registerPeopleRoutes(api: Hono<Env>) {
  const everyone = roles("owner", "staff", "tenant");

  api.get("/people/photos", everyone, async (c) => {
    try {
      return c.json(await listPhotos(actorOf(c)));
    } catch (e) {
      logError("profile photos unavailable", e);
      return c.json(NO_PHOTOS);
    }
  });

  api.post("/people/photo", everyone, async (c) => {
    const a = actorOf(c);
    const target = await targetOf(a, c.req.query("tenant"));
    if (!target) return c.json({ error: "Tenant not found." }, 404);
    const up = await readUpload(c, a);
    if (up instanceof Response) return up;
    const [before] = await db.select({ key: peoplePhotos.photoKey }).from(peoplePhotos).where(eq(peoplePhotos.id, target.id));
    const key = await savePhoto(a, up.bytes, up.ext);
    await db
      .insert(peoplePhotos)
      .values({ ...target, ownerId: a.ownerId, photoKey: key })
      .onConflictDoUpdate({ target: peoplePhotos.id, set: { photoKey: key, updatedAt: new Date() } });
    if (before) await dropPhotoFile(before.key);
    await logActivity(a.id, "update", "profile_photo", target.id);
    return c.json({ url: await signPath(await secret(), key) });
  });

  api.delete("/people/photo", everyone, async (c) => {
    const a = actorOf(c);
    const target = await targetOf(a, c.req.query("tenant"));
    if (!target) return c.json({ error: "Tenant not found." }, 404);
    const [gone] = await db.delete(peoplePhotos).where(eq(peoplePhotos.id, target.id)).returning({ key: peoplePhotos.photoKey });
    if (gone) {
      await dropPhotoFile(gone.key);
      await logActivity(a.id, "remove", "profile_photo", target.id);
    }
    return c.json({ ok: true });
  });
}
