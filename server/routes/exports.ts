import type { Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  activityLog,
  automations,
  chargeAdjustments,
  charges,
  collectionNotes,
  db,
  documents,
  expenses,
  leaseTerms,
  maintenanceRequests,
  meterReadings,
  paymentBatches,
  paymentProofs,
  payments,
  peoplePhotos,
  profiles,
  properties,
  recurringExpenses,
  requestComments,
  settlementDeductions,
  settlements,
  tenancies,
  tenancyAddons,
  tenancyCredits,
  unitReceipts,
  tenants,
  units,
} from "../db/index.ts";
import { actorOf, requirePassword, roles, type Env } from "../core/auth.ts";
import { cappedJson, privateJson, rateLimit, readUpload } from "../core/http.ts";
import { todayIST } from "../core/util.ts";
import { logActivity } from "../domain/data.ts";
import { photoManifest } from "../domain/photoExport.ts";
import { addWaitingPhoto, countWaitingPhotos, isWaitingPhoto, skipWaitingPhotos, waitingPhotos } from "../domain/photoRestore.ts";
import { restoreBackup, RestoreError, workspaceIsEmpty } from "../domain/restore.ts";
import { logError } from "../core/log.ts";

const BACKUP_VERSION = 1;

export async function buildBackup(ownerId: string) {
  const propIds = db.select({ id: properties.id }).from(properties).where(eq(properties.ownerId, ownerId));
  const unitIds = db.select({ id: units.id }).from(units).where(inArray(units.propertyId, propIds));
  const tenancyIds = db.select({ id: tenancies.id }).from(tenancies).where(inArray(tenancies.unitId, unitIds));
  const chargeIds = db.select({ id: charges.id }).from(charges).where(inArray(charges.tenancyId, tenancyIds));
  const requestIds = db.select({ id: maintenanceRequests.id }).from(maintenanceRequests).where(inArray(maintenanceRequests.unitId, unitIds));
  const settlementIds = db.select({ id: settlements.id }).from(settlements).where(eq(settlements.ownerId, ownerId));
  const person = {
    id: profiles.id,
    role: profiles.role,
    fullName: profiles.fullName,
    email: profiles.email,
    phone: profiles.phone,
  };

  const [
    [owner],
    team,
    propertyRows,
    unitRows,
    tenantRows,
    tenancyRows,
    leaseTermRows,
    chargeRows,
    adjustmentRows,
    batchRows,
    paymentRows,
    expenseRows,
    recurringRows,
    requestRows,
    commentRows,
    readingRows,
    documentRows,
    settlementRows,
    deductionRows,
    automationRows,
    addonRows,
    creditRows,
    followUpRows,
    unitReceiptRows,
    proofRows,
    faceRows,
  ] = await db.batch([
    db
      .select({
        ...person,
        upiId: profiles.upiId,
        pan: profiles.pan,
        electricityRate: profiles.electricityRate,
        waterRate: profiles.waterRate,
        locale: profiles.locale,
      })
      .from(profiles)
      .where(and(eq(profiles.id, ownerId), eq(profiles.role, "owner"))),
    db
      .select(person)
      .from(profiles)
      .where(and(eq(profiles.ownerId, ownerId), inArray(profiles.role, ["staff", "tenant"]))),
    db.select().from(properties).where(eq(properties.ownerId, ownerId)).orderBy(properties.id),
    db.select().from(units).where(inArray(units.propertyId, propIds)).orderBy(units.id),
    db.select().from(tenants).where(eq(tenants.ownerId, ownerId)).orderBy(tenants.id),
    db.select().from(tenancies).where(inArray(tenancies.unitId, unitIds)).orderBy(tenancies.id),
    db.select().from(leaseTerms).where(eq(leaseTerms.ownerId, ownerId)).orderBy(leaseTerms.id),
    db.select().from(charges).where(inArray(charges.tenancyId, tenancyIds)).orderBy(charges.id),
    db.select().from(chargeAdjustments).where(eq(chargeAdjustments.ownerId, ownerId)).orderBy(chargeAdjustments.id),
    db.select().from(paymentBatches).where(eq(paymentBatches.ownerId, ownerId)).orderBy(paymentBatches.id),
    db.select().from(payments).where(inArray(payments.chargeId, chargeIds)).orderBy(payments.id),
    db.select().from(expenses).where(inArray(expenses.propertyId, propIds)).orderBy(expenses.id),
    db.select().from(recurringExpenses).where(eq(recurringExpenses.ownerId, ownerId)).orderBy(recurringExpenses.id),
    db.select().from(maintenanceRequests).where(inArray(maintenanceRequests.unitId, unitIds)).orderBy(maintenanceRequests.id),
    db.select().from(requestComments).where(inArray(requestComments.requestId, requestIds)).orderBy(requestComments.id),
    db.select().from(meterReadings).where(inArray(meterReadings.unitId, unitIds)).orderBy(meterReadings.id),
    db.select().from(documents).where(eq(documents.ownerId, ownerId)).orderBy(documents.id),
    db.select().from(settlements).where(eq(settlements.ownerId, ownerId)).orderBy(settlements.id),
    db.select().from(settlementDeductions).where(inArray(settlementDeductions.settlementId, settlementIds)).orderBy(settlementDeductions.id),
    db.select().from(automations).where(eq(automations.ownerId, ownerId)).orderBy(automations.id),
    db.select().from(tenancyAddons).where(eq(tenancyAddons.ownerId, ownerId)).orderBy(tenancyAddons.id),
    db.select().from(tenancyCredits).where(eq(tenancyCredits.ownerId, ownerId)).orderBy(tenancyCredits.id),
    db.select().from(collectionNotes).where(eq(collectionNotes.ownerId, ownerId)).orderBy(collectionNotes.id),
    db.select().from(unitReceipts).where(eq(unitReceipts.ownerId, ownerId)).orderBy(unitReceipts.id),
    db
      .select({
        id: paymentProofs.id,
        paymentId: paymentProofs.paymentId,
        photoKey: paymentProofs.photoKey,
        details: paymentProofs.details,
        createdAt: paymentProofs.createdAt,
      })
      .from(paymentProofs)
      .where(eq(paymentProofs.ownerId, ownerId))
      .orderBy(paymentProofs.id),
    db
      .select({
        profileId: peoplePhotos.profileId,
        tenantId: peoplePhotos.tenantId,
        photoKey: peoplePhotos.photoKey,
        updatedAt: peoplePhotos.updatedAt,
      })
      .from(peoplePhotos)
      .where(eq(peoplePhotos.ownerId, ownerId))
      .orderBy(peoplePhotos.id),
  ]);

  return {
    app: "pOS",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    exportedOn: todayIST(),
    owner: owner ?? null,
    team,
    properties: propertyRows,
    units: unitRows,
    tenants: tenantRows,
    tenancies: tenancyRows,
    leaseTerms: leaseTermRows,
    charges: chargeRows,
    chargeAdjustments: adjustmentRows,
    paymentBatches: batchRows,
    payments: paymentRows,
    expenses: expenseRows,
    recurringExpenses: recurringRows,
    maintenanceRequests: requestRows,
    requestComments: commentRows,
    meterReadings: readingRows,
    documents: documentRows,
    settlements: settlementRows,
    settlementDeductions: deductionRows,
    automations: automationRows,
    tenancyAddons: addonRows,
    tenancyCredits: creditRows,
    collectionNotes: followUpRows,
    unitReceipts: unitReceiptRows,
    paymentProofs: proofRows,
    peoplePhotos: faceRows,
  };
}

export function registerExportRoutes(api: Hono<Env>) {
  api.get("/backup.json", roles("owner"), requirePassword, async (c) => {
    const a = actorOf(c);
    try {
      if (!(await rateLimit(`backup:${a.id}`, 30, 60 * 60_000)))
        return c.json(
          {
            error: "That's a lot of backups in an hour. Try again in a while.",
          },
          429,
        );
    } catch (e) {
      logError("backup rate limit unavailable", e);
    }
    const backup = await buildBackup(a.ownerId);
    await logActivity(a.id, "export", "backup");
    return c.json(backup, 200, { "cache-control": "private, no-store" });
  });

  api.get("/export/photos", roles("owner", "staff", "tenant"), requirePassword, async (c) => {
    const a = actorOf(c);
    try {
      if (!(await rateLimit(`photo-export:${a.id}`, 30, 60 * 60_000)))
        return c.json({ error: "That's a lot of photo exports in an hour. Try again in a while." }, 429);
    } catch (e) {
      logError("photo export rate limit unavailable", e);
    }
    const manifest = await photoManifest(a);
    await logActivity(a.id, "export", "photos");
    return c.json(manifest, 200, { "cache-control": "private, no-store" });
  });

  api.get("/backup/status", roles("owner"), async (c) => {
    const a = actorOf(c);
    const [[last], empty, photosWaiting] = await Promise.all([
      db
        .select({ at: activityLog.createdAt })
        .from(activityLog)
        .where(and(eq(activityLog.actorId, a.id), eq(activityLog.action, "export"), eq(activityLog.entity, "backup")))
        .orderBy(desc(activityLog.createdAt))
        .limit(1),
      workspaceIsEmpty(a.ownerId),
      countWaitingPhotos(a.ownerId),
    ]);
    return c.json({ lastBackupAt: last?.at ?? null, canRestore: empty, photosWaiting });
  });

  api.post("/restore", roles("owner"), async (c) => {
    const a = actorOf(c);
    const tooLarge = () => c.json({ error: "This backup is too large to restore in the app." }, 413);
    if (Number(c.req.header("content-length") ?? 0) > MAX_RESTORE_BYTES) return tooLarge();
    try {
      if (!(await rateLimit(`restore:${a.ownerId}`, 10, 60 * 60_000))) return c.json({ error: "Too many restore attempts. Try again in an hour." }, 429);
    } catch (e) {
      logError("restore rate limit unavailable", e);
      return c.json({ error: "Restore is temporarily unavailable." }, 503);
    }
    const doc = await cappedJson(c, MAX_RESTORE_BYTES);
    if (doc === "too_large") return tooLarge();
    if (!doc) return c.json({ error: "This file isn't a pOS backup." }, 400);
    try {
      const { counts, photos } = await restoreBackup(a.ownerId, doc);
      await logActivity(a.id, "restore", "backup");
      return c.json({ ok: true, restored: counts, photos });
    } catch (e) {
      if (e instanceof RestoreError) return c.json({ error: e.message }, e.message.startsWith("Restore only") ? 409 : 400);
      throw e;
    }
  });

  api.get("/restore/photos", roles("owner"), async (c) => privateJson(c, { groups: await waitingPhotos(actorOf(c).ownerId) }));

  api.post("/restore/photos/:key", roles("owner"), async (c) => {
    const a = actorOf(c);
    const key = c.req.param("key");
    const notWaiting = () => c.json({ error: "This photo isn't waiting to be restored." }, 404);
    if (!(await isWaitingPhoto(a.ownerId, key))) return notWaiting();
    const up = await readUpload(c, a, { key: `restore-photos:${a.ownerId}`, perHour: RESTORE_PHOTOS_PER_HOUR });
    if (up instanceof Response) return up;
    const added = await addWaitingPhoto(a, key, up);
    return added === null ? notWaiting() : c.json({ added });
  });

  api.delete("/restore/photos", roles("owner"), async (c) => {
    const a = actorOf(c);
    await skipWaitingPhotos(a.ownerId);
    await logActivity(a.id, "skip", "restore_photos");
    return c.json({ ok: true });
  });
}

const RESTORE_PHOTOS_PER_HOUR = 3000;
const MAX_RESTORE_BYTES = 15 * 1024 * 1024;
