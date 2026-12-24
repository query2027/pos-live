import { and, asc, countDistinct, eq, isNull } from "drizzle-orm";
import {
  db,
  lockRows,
  maintenanceRequests,
  meterReadings,
  paymentProofs,
  payments,
  peoplePhotos,
  requestComments,
  restorePhotos,
  tenants,
  transaction,
} from "../db/index.ts";
import type { Actor } from "../core/auth.ts";
import { savePhoto, type Upload } from "../core/http.ts";
import { dropPhotoFile } from "./people.ts";
import { bumpSync } from "./sync.ts";

type PhotoLink = Pick<typeof restorePhotos.$inferSelect, "kind" | "targetId" | "details" | "addedAt">;

export async function linkPhoto(ownerId: string, uploadedBy: string, key: string, link: PhotoLink): Promise<boolean> {
  const { kind, targetId } = link;
  if (kind === "owner") {
    const rows = await db
      .insert(peoplePhotos)
      .values({ id: `u:${ownerId}`, ownerId, profileId: ownerId, tenantId: null, photoKey: key })
      .onConflictDoNothing()
      .returning({ id: peoplePhotos.id });
    return rows.length > 0;
  }
  if (targetId === null) return false;
  if (kind === "request") {
    await lockRows("maintenance_requests", [targetId]);
    const [request] = await db.select({ keys: maintenanceRequests.photoKeys }).from(maintenanceRequests).where(eq(maintenanceRequests.id, targetId));
    if (!request) return false;
    await db
      .update(maintenanceRequests)
      .set({ photoKeys: [...request.keys, key] })
      .where(eq(maintenanceRequests.id, targetId));
    return true;
  }
  if (kind === "comment") {
    const rows = await db
      .update(requestComments)
      .set({ photoPath: key })
      .where(and(eq(requestComments.id, targetId), isNull(requestComments.photoPath)))
      .returning({ id: requestComments.id });
    return rows.length > 0;
  }
  if (kind === "meter") {
    const rows = await db
      .update(meterReadings)
      .set({ photoPath: key })
      .where(and(eq(meterReadings.id, targetId), isNull(meterReadings.photoPath)))
      .returning({ id: meterReadings.id });
    return rows.length > 0;
  }
  if (kind === "proof") {
    const [payment] = await db.select({ id: payments.id }).from(payments).where(eq(payments.id, targetId));
    if (!payment) return false;
    const rows = await db
      .insert(paymentProofs)
      .values({ ownerId, paymentId: targetId, photoKey: key, uploadedBy, details: link.details, createdAt: link.addedAt })
      .onConflictDoNothing()
      .returning({ id: paymentProofs.id });
    return rows.length > 0;
  }
  const [tenant] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(and(eq(tenants.id, targetId), eq(tenants.ownerId, ownerId)));
  if (!tenant) return false;
  const rows = await db
    .insert(peoplePhotos)
    .values({ id: `t:${targetId}`, ownerId, profileId: null, tenantId: targetId, photoKey: key })
    .onConflictDoNothing()
    .returning({ id: peoplePhotos.id });
  return rows.length > 0;
}

const waitingFor = (ownerId: string, oldKey: string) => and(eq(restorePhotos.ownerId, ownerId), eq(restorePhotos.oldKey, oldKey));

export async function countWaitingPhotos(ownerId: string): Promise<number> {
  const [row] = await db
    .select({ n: countDistinct(restorePhotos.oldKey) })
    .from(restorePhotos)
    .where(eq(restorePhotos.ownerId, ownerId));
  return Number(row?.n ?? 0);
}

export async function isWaitingPhoto(ownerId: string, oldKey: string): Promise<boolean> {
  const rows = await db.select({ id: restorePhotos.id }).from(restorePhotos).where(waitingFor(ownerId, oldKey)).limit(1);
  return rows.length > 0;
}

export async function waitingPhotos(ownerId: string): Promise<string[][]> {
  const rows = await db
    .select({ key: restorePhotos.oldKey, kind: restorePhotos.kind, targetId: restorePhotos.targetId })
    .from(restorePhotos)
    .where(eq(restorePhotos.ownerId, ownerId))
    .orderBy(asc(restorePhotos.id));
  const groups = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    const id = `${r.kind}:${r.targetId}`;
    const group = groups.get(id);
    if (group) group.push(r.key);
    else groups.set(id, [r.key]);
  }
  return [...groups.values()];
}

export async function addWaitingPhoto(a: Actor, oldKey: string, up: Upload): Promise<boolean | null> {
  const key = await savePhoto(a, up.bytes, up.ext);
  let used = false;
  let found = false;
  try {
    const result = await transaction(async () => {
      const links = await db.delete(restorePhotos).where(waitingFor(a.ownerId, oldKey)).returning();
      let linked = 0;
      for (const link of links) if (await linkPhoto(a.ownerId, a.id, key, link)) linked++;
      return { found: links.length > 0, used: linked > 0 };
    });
    ({ found, used } = result);
  } finally {
    if (!used) await dropPhotoFile(key);
  }
  if (!found) return null;
  if (!(await countWaitingPhotos(a.ownerId))) await bumpSync(a.ownerId);
  return used;
}

export async function skipWaitingPhotos(ownerId: string): Promise<void> {
  await db.delete(restorePhotos).where(eq(restorePhotos.ownerId, ownerId));
  await bumpSync(ownerId);
}
