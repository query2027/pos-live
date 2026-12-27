import { and, eq, isNull } from "drizzle-orm";
import { db, peoplePhotos, photoUploads, profiles, tenants, transaction } from "../db/index.ts";
import type { Actor } from "../core/auth.ts";
import { secret } from "../core/http.ts";
import { deletePhotos, getPhoto, toBase64 } from "../core/storage.ts";
import { photoMime, signPath } from "../core/util.ts";
import { personKey, type PeoplePhotos, type PersonPhoto } from "../../shared/people.ts";
import { logError } from "../core/log.ts";

const NO_PHOTOS: PeoplePhotos = { me: null, meOwn: false, people: [] };

interface Person {
  names: string[];
  profileId: string | null;
  tenantId: number | null;
}

async function peopleOf(ownerId: string): Promise<Person[]> {
  const [team, renters] = await db.batch([
    db
      .select({ id: profiles.id, fullName: profiles.fullName })
      .from(profiles)
      .where(and(eq(profiles.ownerId, ownerId), isNull(profiles.deletedAt))),
    db.select({ id: tenants.id, fullName: tenants.fullName, userId: tenants.userId }).from(tenants).where(eq(tenants.ownerId, ownerId)),
  ]);
  const profileName = new Map(team.map((p) => [p.id, p.fullName]));
  const linked = new Set(renters.map((t) => t.userId).filter(Boolean));
  return [
    ...renters.map((t) => ({ names: [t.fullName, (t.userId && profileName.get(t.userId)) || ""], profileId: t.userId, tenantId: t.id })),
    ...team.filter((p) => !linked.has(p.id)).map((p) => ({ names: [p.fullName], profileId: p.id, tenantId: null })),
  ];
}

const isMe = (a: Actor, p: Person) => p.profileId === a.id || (p.tenantId !== null && a.tenantIds.includes(p.tenantId));
const canSee = (a: Actor, p: Person) => a.role !== "tenant" || p.profileId === a.ownerId || isMe(a, p);

export async function listPhotos(a: Actor): Promise<PeoplePhotos> {
  const rows = await db.select().from(peoplePhotos).where(eq(peoplePhotos.ownerId, a.ownerId));
  if (!rows.length) return NO_PHOTOS;
  const byProfile = new Map(rows.filter((r) => r.profileId).map((r) => [r.profileId!, r.photoKey]));
  const byTenant = new Map(rows.filter((r) => r.tenantId !== null).map((r) => [r.tenantId!, r.photoKey]));
  const everyone = await peopleOf(a.ownerId);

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
  const mine = byProfile.get(a.id);
  let me = mine;
  for (const p of everyone) {
    if (!canSee(a, p)) continue;
    const own = p.profileId ? byProfile.get(p.profileId) : undefined;
    const key = own ?? (p.tenantId !== null ? byTenant.get(p.tenantId) : undefined);
    if (!key) continue;
    if (a.role === "tenant" && isMe(a, p)) me ??= key;
    people.push({
      names: [...new Set(p.names.map(personKey))].filter((n) => n && holders.get(n)?.size === 1),
      url: await signPath(signing, key),
      tenantId: p.tenantId,
      own: !!own,
    });
  }
  return { me: me ? await signPath(signing, me) : null, meOwn: !!mine, people };
}

export type PhotoTarget = Pick<typeof peoplePhotos.$inferInsert, "id" | "ownerId" | "profileId" | "tenantId">;

export async function setPhoto(target: PhotoTarget, photoKey: string): Promise<string | null> {
  return transaction(async () => {
    const added = await db
      .insert(peoplePhotos)
      .values({ ...target, photoKey })
      .onConflictDoNothing()
      .returning({ id: peoplePhotos.id });
    if (added.length) return null;
    const [before] = await db.select({ key: peoplePhotos.photoKey }).from(peoplePhotos).where(eq(peoplePhotos.id, target.id)).for("update");
    await db
      .insert(peoplePhotos)
      .values({ ...target, photoKey })
      .onConflictDoUpdate({ target: peoplePhotos.id, set: { photoKey, updatedAt: new Date() } });
    return before?.key ?? null;
  });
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
