import { and, asc, desc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import {
  accountDeletions,
  activityLog,
  automations,
  chargeAdjustments,
  charges,
  collectionNotes,
  db,
  deletionRequests,
  documents,
  expenses,
  feedback,
  insightCache,
  invites,
  leaseTerms,
  maintenanceRequests,
  meterReadings,
  notifications,
  paymentBatches,
  paymentProofs,
  payments,
  photoUploads,
  profiles,
  properties,
  pushSubscriptions,
  recurringExpenses,
  requestComments,
  sessions,
  settlements,
  syncStamps,
  tenancies,
  tenancyAddons,
  tenancyCredits,
  tenants,
  transaction,
  unitReceipts,
  units,
  users,
} from "../db/index.ts";
import type { Actor } from "../core/auth.ts";
import { deleteAuthUser } from "../core/supabase.ts";
import { deletePhotos } from "../core/storage.ts";
import { isUniqueConflict } from "../core/util.ts";
import { clip } from "../../shared/validate.ts";
import { announce } from "./notifications.ts";
import { logActivity } from "./data.ts";
import { dropPhotoFile, forgetProfilePhoto, profilePhotoData } from "./people.ts";
import { errorSummary, logError } from "../core/log.ts";

const DAY = 24 * 60 * 60_000;
export const OWNER_GRACE_DAYS = 14;
export const DELETION_REASON_MAX = 500;
export const MAX_DELETION_ATTEMPTS = 30;
const AUTH_SUPABASE = "supabase:";

export const FORMER_NAME = { staff: "Former staff member", tenant: "Former tenant" } as const;

export class DataRightsError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly code: string;
  constructor(message: string, status: 400 | 403 | 404 | 409, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const dayLabel = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

const supabaseId = (authId: string | null | undefined) => (authId?.startsWith(AUTH_SUPABASE) ? authId.slice(AUTH_SUPABASE.length) : "");

export interface DeletionState {
  role: Actor["role"];
  request: { id: number; status: "pending" | "declined" | "approved"; reason: string; createdAt: Date; decidedAt: Date | null } | null;
  scheduled: { requestedAt: Date; dueAt: Date } | null;
  graceDays: number;
}

export async function deletionState(a: Actor): Promise<DeletionState> {
  if (a.role === "owner") {
    const [row] = await db
      .select({ requestedAt: accountDeletions.requestedAt, dueAt: accountDeletions.dueAt })
      .from(accountDeletions)
      .where(eq(accountDeletions.userId, a.id))
      .limit(1);
    return { role: a.role, request: null, scheduled: row ?? null, graceDays: OWNER_GRACE_DAYS };
  }
  const [row] = await db
    .select()
    .from(deletionRequests)
    .where(eq(deletionRequests.requesterId, a.id))
    .orderBy(sql`${deletionRequests.createdAt} desc`, sql`${deletionRequests.id} desc`)
    .limit(1);
  const request =
    row && row.status !== "cancelled"
      ? {
          id: row.id,
          status: row.status as "pending" | "declined" | "approved",
          reason: row.reason,
          createdAt: row.createdAt,
          decidedAt: row.decidedAt,
        }
      : null;
  return { role: a.role, request, scheduled: null, graceDays: OWNER_GRACE_DAYS };
}

export async function requestDeletion(a: Actor, reasonRaw: unknown): Promise<DeletionState> {
  if (a.role === "owner")
    throw new DataRightsError("Owners delete their account in Settings → Privacy & security → Delete account.", 400, "owner_uses_schedule");
  const reason = typeof reasonRaw === "string" ? clip(reasonRaw.trim(), DELETION_REASON_MAX) : "";
  try {
    const [row] = await db
      .insert(deletionRequests)
      .values({ requesterId: a.id, ownerId: a.ownerId, role: a.role, reason })
      .returning({ id: deletionRequests.id });
    await logActivity(a.id, "request", "account_deletion", row.id);
    await announce([
      {
        ownerId: a.ownerId,
        recipientId: a.ownerId,
        kind: "account_deletion",
        title: `${a.name} asked to delete their pOS account`,
        body: reason ? `Reason: ${reason}` : "Review it under More → Account deletion requests.",
        url: "/more/deletion-requests",
        entity: "deletion_request",
        entityId: row.id,
        dedupe: `deletion-request:${row.id}`,
      },
    ]);
  } catch (e) {
    if (isUniqueConflict(e, "deletion_requests_open_uq"))
      throw new DataRightsError("You've already asked. Your owner hasn't answered yet.", 409, "deletion_pending");
    throw e;
  }
  return deletionState(a);
}

export async function cancelDeletionRequest(a: Actor): Promise<DeletionState> {
  const gone = await db
    .update(deletionRequests)
    .set({ status: "cancelled", decidedAt: new Date(), decidedBy: a.id })
    .where(and(eq(deletionRequests.requesterId, a.id), eq(deletionRequests.status, "pending")))
    .returning({ id: deletionRequests.id });
  if (!gone.length) throw new DataRightsError("There's no open request to cancel.", 404, "deletion_none");
  await logActivity(a.id, "cancel", "account_deletion", gone[0].id);
  return deletionState(a);
}

export async function listDeletionRequests(ownerId: string) {
  const rows = await db
    .select({
      id: deletionRequests.id,
      role: deletionRequests.role,
      status: deletionRequests.status,
      reason: deletionRequests.reason,
      createdAt: deletionRequests.createdAt,
      decidedAt: deletionRequests.decidedAt,
      name: profiles.fullName,
      email: profiles.email,
    })
    .from(deletionRequests)
    .innerJoin(profiles, eq(profiles.id, deletionRequests.requesterId))
    .where(and(eq(deletionRequests.ownerId, ownerId), inArray(deletionRequests.status, ["pending", "approved", "declined"])))
    .orderBy(sql`${deletionRequests.createdAt} desc`)
    .limit(100);
  return rows.map((r) => ({ ...r, name: r.name || r.email || FORMER_NAME[r.role as "staff" | "tenant"] }));
}

async function pendingRequest(owner: Actor, id: number) {
  const [row] = await db
    .select()
    .from(deletionRequests)
    .where(and(eq(deletionRequests.id, id), eq(deletionRequests.ownerId, owner.ownerId)))
    .limit(1);
  if (!row) throw new DataRightsError("Request not found.", 404, "deletion_not_found");
  if (row.status !== "pending") throw new DataRightsError("This request has already been answered.", 409, "deletion_answered");
  return row;
}

export async function declineDeletionRequest(owner: Actor, id: number, noteRaw: unknown) {
  const row = await pendingRequest(owner, id);
  const note = typeof noteRaw === "string" ? clip(noteRaw.trim(), DELETION_REASON_MAX) : "";
  if (!note) throw new DataRightsError("Say why, so they know what to do next.", 400, "deletion_note_needed");
  const done = await db
    .update(deletionRequests)
    .set({ status: "declined", decidedAt: new Date(), decidedBy: owner.id })
    .where(and(eq(deletionRequests.id, row.id), eq(deletionRequests.status, "pending")))
    .returning({ id: deletionRequests.id });
  if (!done.length) throw new DataRightsError("This request has already been answered.", 409, "deletion_answered");
  await logActivity(owner.id, "decline", "account_deletion", row.id);
  await announce([
    {
      ownerId: owner.ownerId,
      recipientId: row.requesterId,
      kind: "account_deletion",
      title: "Your account deletion request was declined",
      body: `${owner.name}: ${note}`,
      url: "/settings/delete-account",
      entity: "deletion_request",
      entityId: row.id,
      dedupe: `deletion-declined:${row.id}`,
    },
  ]);
  return { ok: true };
}

async function closeMemberAccount(userId: string, role: "staff" | "tenant", now: Date): Promise<string> {
  const [u] = await db.select({ authId: users.authId }).from(users).where(eq(users.id, userId)).limit(1);
  const authId = supabaseId(u?.authId);
  const former = FORMER_NAME[role];
  await db.update(profiles).set({ fullName: former, email: "", phone: "", upiId: "", pan: "", locale: "en", deletedAt: now }).where(eq(profiles.id, userId));
  await db.update(maintenanceRequests).set({ raisedByName: former }).where(eq(maintenanceRequests.raisedBy, userId));
  await db.update(requestComments).set({ authorName: former }).where(eq(requestComments.authorId, userId));
  await db.update(meterReadings).set({ recordedByName: former }).where(eq(meterReadings.recordedBy, userId));
  await db.update(tenants).set({ userId: null }).where(eq(tenants.userId, userId));
  await db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  await db.delete(notifications).where(eq(notifications.recipientId, userId));
  await db.update(feedback).set({ userId: null }).where(eq(feedback.userId, userId));
  await db.delete(users).where(eq(users.id, userId));
  await db
    .insert(accountDeletions)
    .values({ userId, requestedAt: now, dueAt: now, authId })
    .onConflictDoUpdate({ target: accountDeletions.userId, set: { dueAt: now, authId, attempts: 0, lastError: "" } });
  return authId;
}

export async function approveDeletionRequest(owner: Actor, id: number) {
  const row = await pendingRequest(owner, id);
  const role = row.role === "staff" ? "staff" : "tenant";
  const now = new Date();
  const photo = await transaction(async () => {
    const claimed = await db
      .update(deletionRequests)
      .set({ status: "approved", decidedAt: now, decidedBy: owner.id, completedAt: now })
      .where(and(eq(deletionRequests.id, row.id), eq(deletionRequests.status, "pending")))
      .returning({ id: deletionRequests.id });
    if (!claimed.length) throw new DataRightsError("This request has already been answered.", 409, "deletion_answered");
    const photoKey = await forgetProfilePhoto(row.requesterId);
    await closeMemberAccount(row.requesterId, role, now);
    return photoKey;
  });
  if (photo) await dropPhotoFile(photo);
  await logActivity(owner.id, "approve", "account_deletion", row.id);
  await processAccountDeletions(Date.now(), [row.requesterId]).catch((e) => logError("account deletion: sign-in removal deferred", e));
  return { ok: true };
}

export async function removeMember(owner: Actor, memberId: string) {
  const now = new Date();
  const photo = await transaction(async () => {
    const [p] = await db.select().from(profiles).where(eq(profiles.id, memberId)).for("update");
    if (!p || p.ownerId !== owner.ownerId || p.id === owner.id || p.role === "owner" || p.deletedAt)
      throw new DataRightsError("Person not found.", 404, "member_not_found");
    await db
      .update(deletionRequests)
      .set({ status: "approved", decidedAt: now, decidedBy: owner.id, completedAt: now })
      .where(and(eq(deletionRequests.requesterId, p.id), eq(deletionRequests.status, "pending")));
    await db
      .update(maintenanceRequests)
      .set({ assignedTo: null })
      .where(and(eq(maintenanceRequests.assignedTo, p.id), ne(maintenanceRequests.status, "done")));
    const photoKey = await forgetProfilePhoto(p.id);
    await closeMemberAccount(p.id, p.role === "staff" ? "staff" : "tenant", now);
    return photoKey;
  });
  if (photo) await dropPhotoFile(photo);
  await logActivity(owner.id, "remove", "member", memberId);
  await processAccountDeletions(Date.now(), [memberId]).catch((e) => logError("member removal: sign-in removal deferred", e));
  return { ok: true };
}

async function teamRecipients(ownerId: string): Promise<string[]> {
  const rows = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(and(eq(profiles.ownerId, ownerId), inArray(profiles.role, ["staff", "tenant"]), isNull(profiles.deletedAt)));
  return rows.map((r) => r.id);
}

export async function scheduleOwnerDeletion(owner: Actor, now = Date.now()): Promise<DeletionState> {
  if (owner.role !== "owner") throw new DataRightsError("Ask your owner to delete your account instead.", 403, "not_owner");
  const [u] = await db.select({ authId: users.authId }).from(users).where(eq(users.id, owner.id)).limit(1);
  const dueAt = new Date(now + OWNER_GRACE_DAYS * DAY);
  const created = await db
    .insert(accountDeletions)
    .values({ userId: owner.id, requestedAt: new Date(now), dueAt, authId: supabaseId(u?.authId) })
    .onConflictDoNothing()
    .returning({ dueAt: accountDeletions.dueAt });
  if (created.length) {
    await logActivity(owner.id, "schedule", "account_deletion", owner.id);
    const team = await teamRecipients(owner.ownerId);
    await announce(
      team.map((recipientId) => ({
        ownerId: owner.ownerId,
        recipientId,
        kind: "account_deletion" as const,
        title: "This pOS workspace is closing",
        body: `${owner.name} is deleting this workspace on ${dayLabel(dueAt)}. Download your data from Settings before then.`,
        url: "/settings",
        entity: "workspace",
        entityId: owner.ownerId,
        dedupe: `workspace-closing:${now}`,
      })),
    );
  }
  return deletionState(owner);
}

export async function cancelOwnerDeletion(owner: Actor): Promise<DeletionState> {
  if (owner.role !== "owner") throw new DataRightsError("There's no scheduled deletion to cancel.", 404, "deletion_none");
  const gone = await db
    .delete(accountDeletions)
    .where(and(eq(accountDeletions.userId, owner.id), sql`${accountDeletions.dueAt} > now()`))
    .returning({ userId: accountDeletions.userId });
  if (!gone.length) throw new DataRightsError("There's no scheduled deletion to cancel.", 404, "deletion_none");
  await logActivity(owner.id, "cancel", "account_deletion", owner.id);
  const team = await teamRecipients(owner.ownerId);
  await announce(
    team.map((recipientId) => ({
      ownerId: owner.ownerId,
      recipientId,
      kind: "account_deletion" as const,
      title: "This pOS workspace is staying open",
      body: `${owner.name} cancelled the deletion. Nothing changes for you.`,
      url: "/",
      entity: "workspace",
      entityId: owner.ownerId,
      dedupe: `workspace-staying:${Date.now()}`,
    })),
  );
  return deletionState(owner);
}

export async function eraseWorkspace(ownerId: string): Promise<string[]> {
  return transaction(async () => {
    const people = (await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.ownerId, ownerId))).map((r) => r.id);
    const photoKeys = (await db.select({ key: photoUploads.key }).from(photoUploads).where(eq(photoUploads.ownerId, ownerId))).map((r) => r.key);
    const propIds = db.select({ id: properties.id }).from(properties).where(eq(properties.ownerId, ownerId));
    const unitIds = db.select({ id: units.id }).from(units).where(inArray(units.propertyId, propIds));
    const tenantIds = db.select({ id: tenants.id }).from(tenants).where(eq(tenants.ownerId, ownerId));
    const tenancyIds = db
      .select({ id: tenancies.id })
      .from(tenancies)
      .where(or(inArray(tenancies.unitId, unitIds), inArray(tenancies.tenantId, tenantIds)));
    const chargeIds = db.select({ id: charges.id }).from(charges).where(inArray(charges.tenancyId, tenancyIds));
    const batchIds = db.select({ id: paymentBatches.id }).from(paymentBatches).where(eq(paymentBatches.ownerId, ownerId));

    await db.delete(documents).where(or(eq(documents.ownerId, ownerId), inArray(documents.tenancyId, tenancyIds), inArray(documents.batchId, batchIds)));
    await db.delete(paymentProofs).where(eq(paymentProofs.ownerId, ownerId));
    await db.delete(tenancyCredits).where(eq(tenancyCredits.ownerId, ownerId));
    await db.delete(collectionNotes).where(eq(collectionNotes.ownerId, ownerId));
    await db.delete(chargeAdjustments).where(eq(chargeAdjustments.ownerId, ownerId));
    await db.delete(payments).where(or(inArray(payments.chargeId, chargeIds), inArray(payments.batchId, batchIds)));
    await db.delete(paymentBatches).where(eq(paymentBatches.ownerId, ownerId));

    await db.delete(settlements).where(eq(settlements.ownerId, ownerId));
    await db.delete(leaseTerms).where(eq(leaseTerms.ownerId, ownerId));
    await db.delete(tenancyAddons).where(eq(tenancyAddons.ownerId, ownerId));
    await db.delete(unitReceipts).where(eq(unitReceipts.ownerId, ownerId));
    await db.delete(invites).where(eq(invites.ownerId, ownerId));
    await db.delete(notifications).where(eq(notifications.ownerId, ownerId));
    await db.delete(pushSubscriptions).where(eq(pushSubscriptions.ownerId, ownerId));
    await db.delete(insightCache).where(eq(insightCache.ownerId, ownerId));
    await db.delete(syncStamps).where(eq(syncStamps.ownerId, ownerId));
    await db.delete(automations).where(eq(automations.ownerId, ownerId));
    await db.delete(deletionRequests).where(eq(deletionRequests.ownerId, ownerId));

    await db.delete(recurringExpenses).where(eq(recurringExpenses.ownerId, ownerId));
    await db.delete(properties).where(eq(properties.ownerId, ownerId));
    await db.delete(tenants).where(eq(tenants.ownerId, ownerId));
    await db.delete(photoUploads).where(eq(photoUploads.ownerId, ownerId));

    if (people.length) {
      await db.delete(activityLog).where(inArray(activityLog.actorId, people));
      await db
        .update(feedback)
        .set({ userId: null, ownerId: null })
        .where(or(eq(feedback.ownerId, ownerId), inArray(feedback.userId, people)));
    }
    await db.delete(profiles).where(and(eq(profiles.ownerId, ownerId), sql`${profiles.id} <> ${ownerId}`));
    await db.delete(profiles).where(eq(profiles.id, ownerId));
    await db.delete(users).where(eq(users.id, ownerId));
    return photoKeys;
  });
}

export async function processAccountDeletions(now = Date.now(), only?: string[]) {
  const due = await db
    .select()
    .from(accountDeletions)
    .where(
      and(
        lte(accountDeletions.dueAt, new Date(now)),
        lt(accountDeletions.attempts, MAX_DELETION_ATTEMPTS),
        only ? inArray(accountDeletions.userId, only) : undefined,
      ),
    )
    .orderBy(asc(accountDeletions.dueAt))
    .limit(25);
  let done = 0;
  let failed = 0;
  for (const row of due) {
    try {
      const [p] = await db.select({ role: profiles.role, ownerId: profiles.ownerId }).from(profiles).where(eq(profiles.id, row.userId)).limit(1);
      if (p?.role === "owner" && p.ownerId === row.userId) {
        const photos = await eraseWorkspace(row.userId);
        await deletePhotos(photos).catch((e) => logError("account deletion: photos not removed", e));
        console.log("account deletion: workspace erased", photos.length, "photos");
      }
      if (row.authId) await deleteAuthUser(row.authId);
      await db.delete(accountDeletions).where(eq(accountDeletions.userId, row.userId));
      done++;
    } catch (e) {
      failed++;
      logError("account deletion failed, will retry", e);
      await db
        .update(accountDeletions)
        .set({ attempts: sql`${accountDeletions.attempts} + 1`, lastError: clip(errorSummary(e), 200) })
        .where(eq(accountDeletions.userId, row.userId))
        .catch(() => undefined);
    }
  }
  return { done, failed };
}

export const PERSONAL_EXPORT_VERSION = 1;

export async function personalData(a: Actor) {
  const [[account], [profile], devices, pushDevices, inbox, notes, requests, activity] = await db.batch([
    db
      .select({ email: users.email, name: users.name, createdAt: users.createdAt, lastSignInAt: users.lastSignInAt })
      .from(users)
      .where(eq(users.id, a.id))
      .limit(1),
    db
      .select({
        role: profiles.role,
        fullName: profiles.fullName,
        email: profiles.email,
        phone: profiles.phone,
        upiId: profiles.upiId,
        pan: profiles.pan,
        locale: profiles.locale,
        createdAt: profiles.createdAt,
      })
      .from(profiles)
      .where(eq(profiles.id, a.id))
      .limit(1),
    db
      .select({ userAgent: sessions.userAgent, location: sessions.location, createdAt: sessions.createdAt, seenAt: sessions.seenAt })
      .from(sessions)
      .where(eq(sessions.userId, a.id))
      .orderBy(desc(sessions.seenAt)),
    db
      .select({ userAgent: pushSubscriptions.userAgent, createdAt: pushSubscriptions.createdAt })
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.userId, a.id))
      .orderBy(pushSubscriptions.id),
    db
      .select({
        kind: notifications.kind,
        title: notifications.title,
        body: notifications.body,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .where(eq(notifications.recipientId, a.id))
      .orderBy(notifications.id),
    db.select({ message: feedback.message, createdAt: feedback.createdAt }).from(feedback).where(eq(feedback.userId, a.id)).orderBy(feedback.id),
    db
      .select({
        status: deletionRequests.status,
        reason: deletionRequests.reason,
        createdAt: deletionRequests.createdAt,
        decidedAt: deletionRequests.decidedAt,
      })
      .from(deletionRequests)
      .where(eq(deletionRequests.requesterId, a.id))
      .orderBy(deletionRequests.id),
    db
      .select({ action: activityLog.action, entity: activityLog.entity, entityId: activityLog.entityId, createdAt: activityLog.createdAt })
      .from(activityLog)
      .where(eq(activityLog.actorId, a.id))
      .orderBy(activityLog.id),
  ]);

  const base = {
    app: "pOS",
    kind: "personal-data",
    version: PERSONAL_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    role: a.role,
    account: account ?? null,
    profile: profile ?? null,
    profilePhoto: await profilePhotoData(a.id),
    devices,
    pushDevices,
    notifications: inbox,
    feedback: notes,
    deletionRequests: requests,
    activity,
  };

  if (a.role === "tenant") return { ...base, tenant: await tenantRecords(a) };
  if (a.role === "staff") return { ...base, staff: await staffRecords(a) };
  return base;
}

async function tenantRecords(a: Actor) {
  const mine = and(eq(tenants.userId, a.id), eq(tenants.ownerId, a.ownerId));
  const tenantIds = db.select({ id: tenants.id }).from(tenants).where(mine);
  const tenancyIds = db.select({ id: tenancies.id }).from(tenancies).where(inArray(tenancies.tenantId, tenantIds));
  const chargeIds = db.select({ id: charges.id }).from(charges).where(inArray(charges.tenancyId, tenancyIds));
  const [records, tenancyRows, termRows, chargeRows, paymentRows, documentRows, settlementRows, requestRows, commentRows] = await db.batch([
    db
      .select({
        fullName: tenants.fullName,
        phone: tenants.phone,
        email: tenants.email,
        pan: tenants.pan,
        idNote: tenants.idNote,
        emergencyContact: tenants.emergencyContact,
        moveInDate: tenants.moveInDate,
        deposit: tenants.deposit,
        createdAt: tenants.createdAt,
      })
      .from(tenants)
      .where(mine)
      .orderBy(tenants.id),
    db
      .select({
        id: tenancies.id,
        unit: units.label,
        property: properties.name,
        rent: tenancies.rent,
        dueDay: tenancies.dueDay,
        deposit: tenancies.deposit,
        startDate: tenancies.startDate,
        endDate: tenancies.endDate,
        moveOutDate: tenancies.moveOutDate,
        status: tenancies.status,
        noticeGivenOn: tenancies.noticeGivenOn,
      })
      .from(tenancies)
      .innerJoin(units, eq(units.id, tenancies.unitId))
      .innerJoin(properties, eq(properties.id, units.propertyId))
      .where(inArray(tenancies.id, tenancyIds))
      .orderBy(tenancies.id),
    db
      .select({
        tenancyId: leaseTerms.tenancyId,
        startDate: leaseTerms.startDate,
        endDate: leaseTerms.endDate,
        rent: leaseTerms.rent,
        dueDay: leaseTerms.dueDay,
        deposit: leaseTerms.deposit,
        reason: leaseTerms.reason,
      })
      .from(leaseTerms)
      .where(inArray(leaseTerms.tenancyId, tenancyIds))
      .orderBy(leaseTerms.id),
    db
      .select({
        id: charges.id,
        tenancyId: charges.tenancyId,
        month: charges.month,
        amount: charges.amount,
        dueDate: charges.dueDate,
        status: charges.status,
        lines: charges.lines,
      })
      .from(charges)
      .where(inArray(charges.id, chargeIds))
      .orderBy(charges.id),
    db
      .select({
        chargeId: payments.chargeId,
        amount: payments.amount,
        method: payments.method,
        utr: payments.utr,
        status: payments.status,
        paidOn: payments.paidOn,
        note: payments.note,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(inArray(payments.chargeId, chargeIds))
      .orderBy(payments.id),
    db
      .select({ kind: documents.kind, number: documents.number, createdAt: documents.createdAt })
      .from(documents)
      .where(inArray(documents.tenancyId, tenancyIds))
      .orderBy(documents.id),
    db.select().from(settlements).where(inArray(settlements.tenancyId, tenancyIds)).orderBy(settlements.id),
    db
      .select({
        id: maintenanceRequests.id,
        title: maintenanceRequests.title,
        description: maintenanceRequests.description,
        status: maintenanceRequests.status,
        priority: maintenanceRequests.priority,
        createdAt: maintenanceRequests.createdAt,
      })
      .from(maintenanceRequests)
      .where(eq(maintenanceRequests.raisedBy, a.id))
      .orderBy(maintenanceRequests.id),
    db
      .select({ requestId: requestComments.requestId, body: requestComments.body, createdAt: requestComments.createdAt })
      .from(requestComments)
      .where(eq(requestComments.authorId, a.id))
      .orderBy(requestComments.id),
  ]);
  return {
    records,
    tenancies: tenancyRows,
    leaseTerms: termRows,
    charges: chargeRows,
    payments: paymentRows,
    documents: documentRows,
    settlements: settlementRows.map(({ ownerId: _owner, finalizedBy: _by, ...rest }) => rest),
    requests: requestRows,
    comments: commentRows,
  };
}

async function staffRecords(a: Actor) {
  const [assigned, raised, commentRows, expenseRows, readingRows] = await db.batch([
    db
      .select({ id: maintenanceRequests.id, title: maintenanceRequests.title, status: maintenanceRequests.status, createdAt: maintenanceRequests.createdAt })
      .from(maintenanceRequests)
      .where(eq(maintenanceRequests.assignedTo, a.id))
      .orderBy(maintenanceRequests.id),
    db
      .select({
        id: maintenanceRequests.id,
        title: maintenanceRequests.title,
        description: maintenanceRequests.description,
        status: maintenanceRequests.status,
        createdAt: maintenanceRequests.createdAt,
      })
      .from(maintenanceRequests)
      .where(eq(maintenanceRequests.raisedBy, a.id))
      .orderBy(maintenanceRequests.id),
    db
      .select({ requestId: requestComments.requestId, body: requestComments.body, createdAt: requestComments.createdAt })
      .from(requestComments)
      .where(eq(requestComments.authorId, a.id))
      .orderBy(requestComments.id),
    db
      .select({
        category: expenses.category,
        amount: expenses.amount,
        date: expenses.date,
        note: expenses.note,
        approved: expenses.approved,
        createdAt: expenses.createdAt,
      })
      .from(expenses)
      .where(eq(expenses.submittedBy, a.id))
      .orderBy(expenses.id),
    db
      .select({
        kind: meterReadings.kind,
        reading: meterReadings.reading,
        readOn: meterReadings.readOn,
        status: meterReadings.status,
        createdAt: meterReadings.createdAt,
      })
      .from(meterReadings)
      .where(eq(meterReadings.recordedBy, a.id))
      .orderBy(meterReadings.id),
  ]);
  return { assignedRequests: assigned, raisedRequests: raised, comments: commentRows, expenses: expenseRows, meterReadings: readingRows };
}
