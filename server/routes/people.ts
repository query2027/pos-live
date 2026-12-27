import type { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { db, peoplePhotos, tenants } from "../db/index.ts";
import { actorOf, roles, type Actor, type Env } from "../core/auth.ts";
import { readUpload, savePhoto, secret } from "../core/http.ts";
import { signPath } from "../core/util.ts";
import { logActivity } from "../domain/data.ts";
import { dropPhotoFile, listPhotos, setPhoto, type PhotoTarget } from "../domain/people.ts";
import { logError } from "../core/log.ts";

const PHOTOS_PER_HOUR = 20;

async function targetOf(a: Actor, tenant: string | undefined): Promise<PhotoTarget | null> {
  if (tenant === undefined) return { id: `u:${a.id}`, ownerId: a.ownerId, profileId: a.id, tenantId: null };
  const tenantId = Number(tenant);
  if (a.role !== "owner" || !Number.isInteger(tenantId) || tenantId <= 0) return null;
  const [row] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(and(eq(tenants.id, tenantId), eq(tenants.ownerId, a.ownerId)));
  return row ? { id: `t:${row.id}`, ownerId: a.ownerId, profileId: null, tenantId: row.id } : null;
}

export function registerPeopleRoutes(api: Hono<Env>) {
  const everyone = roles("owner", "staff", "tenant");

  api.get("/people/photos", everyone, async (c) => {
    try {
      return c.json(await listPhotos(actorOf(c)));
    } catch (e) {
      logError("profile photos unavailable", e);
      return c.json({ error: "Profile photos are unavailable right now." }, 503);
    }
  });

  api.post("/people/photo", everyone, async (c) => {
    const a = actorOf(c);
    const target = await targetOf(a, c.req.query("tenant"));
    if (!target) return c.json({ error: "Tenant not found." }, 404);
    const up = await readUpload(c, a, { key: `profile-photos:${a.id}`, perHour: PHOTOS_PER_HOUR });
    if (up instanceof Response) return up;
    const key = await savePhoto(a, up.bytes, up.ext);
    let before: string | null;
    try {
      before = await setPhoto(target, key);
    } catch (e) {
      await dropPhotoFile(key);
      throw e;
    }
    if (before) await dropPhotoFile(before);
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
