import { and, eq, isNull } from "drizzle-orm";
import { db, peoplePhotos, photoUploads, profiles, tenants } from "../db/index.ts";
import type { Actor } from "../core/auth.ts";
import { secret } from "../core/http.ts";
import { deletePhotos, getPhoto, toBase64 } from "../core/storage.ts";
import { photoMime, signPath } from "../core/util.ts";
import { personKey, type PeoplePhotos, type PersonPhoto } from "../../shared/people.ts";
import { logError } from "../core/log.ts";

export const NO_PHOTOS: PeoplePhotos = { me: null, people: [] };

interface Person {
  names: string[];
  profileId: string | null;
  tenantId: number | null;
}

async function peopleFor(a: Actor): Promise<Person[]> {
  const [team, renters] = await db.batch([
    db
      .select({ id: profiles.id, fullName: profiles.fullName })
      .from(profiles)
      .where(and(eq(profiles.ownerId, a.ownerId), isNull(profiles.deletedAt))),
    db.select({ id: tenants.id, fullName: tenants.fullName, userId: tenants.userId }).from(tenants).where(eq(tenants.ownerId, a.ownerId)),
  ]);
  const profileName = new Map(team.map((p) => [p.id, p.fullName]));
  const linked = new Set(renters.map((t) => t.userId).filter(Boolean));
  const everyone: Person[] = [
    ...renters.map((t) => ({ names: [t.fullName, (t.userId && profileName.get(t.userId)) || ""], profileId: t.userId, tenantId: t.id })),
    ...team.filter((p) => !linked.has(p.id)).map((p) => ({ names: [p.fullName], profileId: p.id, tenantId: null })),
  ];
  if (a.role !== "tenant") return everyone;
  return everyone.filter((p) => p.profileId === a.id || p.profileId === a.ownerId || (p.tenantId !== null && a.tenantIds.includes(p.tenantId)));
}

export async function listPhotos(a: Actor): Promise<PeoplePhotos> {
  const rows = await db.select().from(peoplePhotos).where(eq(peoplePhotos.ownerId, a.ownerId));
  if (!rows.length) return NO_PHOTOS;
  const byProfile = new Map(rows.filter((r) => r.profileId).map((r) => [r.profileId!, r.photoKey]));
  const byTenant = new Map(rows.filter((r) => r.tenantId !== null).map((r) => [r.tenantId!, r.photoKey]));
  const everyone = await peopleFor(a);

  const holders = new Map<string, Set<string>>();
  for (const p of everyone)
    for (const name of p.names) {
      const key = personKey(name);
      if (!key) continue;
      const who = p.profileId ? `u:${p.profileId}` : `t:${p.tenantId}`;
      holders.set(key, (holders.get(key) ?? new Set<string>()).add(who));
    }

  const signing = await secret();
  const people: PersonPhoto[] = [];
  for (const p of everyone) {
    const own = p.profileId ? byProfile.get(p.profileId) : undefined;
    const key = own ?? (p.tenantId !== null ? byTenant.get(p.tenantId) : undefined);
    if (!key) continue;
    people.push({
      names: [...new Set(p.names.map(personKey))].filter((n) => n && holders.get(n)?.size === 1),
      url: await signPath(signing, key),
      tenantId: p.tenantId,
      own: !!own,
    });
  }
  const mine = byProfile.get(a.id);
  return { me: mine ? await signPath(signing, mine) : null, people };
}

export async function dropPhotoFile(key: string) {
  try {
    await db.delete(photoUploads).where(eq(photoUploads.key, key));
    await deletePhotos([key]);
  } catch (e) {
    logError("an old profile photo could not be removed", e);
  }
}

export async function forgetProfilePhoto(profileId: string): Promise<string | null> {
  const [gone] = await db.delete(peoplePhotos).where(eq(peoplePhotos.profileId, profileId)).returning({ key: peoplePhotos.photoKey });
  return gone?.key ?? null;
}

export async function profilePhotoData(profileId: string): Promise<string | null> {
  try {
    const [row] = await db.select({ key: peoplePhotos.photoKey }).from(peoplePhotos).where(eq(peoplePhotos.profileId, profileId));
    const bytes = row ? await getPhoto(row.key) : null;
    return row && bytes ? `data:${photoMime(row.key)};base64,${toBase64(new Uint8Array(bytes))}` : null;
  } catch (e) {
    logError("profile photo left out of the export", e);
    return null;
  }
}
