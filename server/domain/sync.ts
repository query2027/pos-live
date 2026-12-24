import { eq, sql } from "drizzle-orm";
import { db, syncStamps } from "../db/index.ts";
import { logError } from "../core/log.ts";

export async function bumpSync(ownerId: string) {
  try {
    await db
      .insert(syncStamps)
      .values({ ownerId, version: 1, updatedAt: new Date() })
      .onConflictDoUpdate({
        target: syncStamps.ownerId,
        set: { version: sql`${syncStamps.version} + 1`, updatedAt: new Date() },
      });
  } catch (e) {
    logError("sync bump failed", e);
  }
}

export async function syncVersion(ownerId: string): Promise<number> {
  const [r] = await db.select({ v: syncStamps.version }).from(syncStamps).where(eq(syncStamps.ownerId, ownerId));
  return r?.v ?? 0;
}
