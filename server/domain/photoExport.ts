import { and, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  charges,
  db,
  maintenanceRequests,
  meterReadings,
  paymentBatches,
  paymentProofs,
  payments,
  peoplePhotos,
  profiles,
  properties,
  requestComments,
  tenancies,
  tenants,
  units,
} from "../db/index.ts";
import type { Actor } from "../core/auth.ts";
import { signKeys } from "../core/http.ts";
import type { PhotoExportItem, PhotoExportManifest } from "../../shared/photoExport.ts";

const dayIST = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);

export async function photoManifest(a: Actor): Promise<PhotoExportManifest> {
  const nobody = sql`false`;
  const myProofs = a.role === "owner" ? undefined : a.role === "tenant" ? eq(tenants.userId, a.id) : nobody;
  const myRequests =
    a.role === "owner"
      ? undefined
      : a.role === "tenant"
        ? eq(maintenanceRequests.raisedBy, a.id)
        : or(eq(maintenanceRequests.raisedBy, a.id), eq(maintenanceRequests.assignedTo, a.id));
  const myComments = a.role === "owner" ? undefined : eq(requestComments.authorId, a.id);
  const myReadings = a.role === "owner" ? undefined : a.role === "staff" ? eq(meterReadings.recordedBy, a.id) : nobody;
  const myFace =
    a.role === "owner" ? undefined : or(eq(peoplePhotos.profileId, a.id), a.tenantIds.length ? inArray(peoplePhotos.tenantId, a.tenantIds) : undefined);
  const place = { unit: units.label, property: properties.name };

  const [proofs, requests, comments, readings, faces] = await db.batch([
    db
      .select({
        ...place,
        key: paymentProofs.photoKey,
        paidOn: payments.paidOn,
        amount: payments.amount,
        batchAmount: paymentBatches.amount,
        utr: payments.utr,
        tenant: tenants.fullName,
      })
      .from(paymentProofs)
      .innerJoin(payments, eq(payments.id, paymentProofs.paymentId))
      .leftJoin(paymentBatches, eq(paymentBatches.id, payments.batchId))
      .innerJoin(charges, eq(charges.id, payments.chargeId))
      .innerJoin(tenancies, eq(tenancies.id, charges.tenancyId))
      .innerJoin(tenants, eq(tenants.id, tenancies.tenantId))
      .innerJoin(units, eq(units.id, tenancies.unitId))
      .innerJoin(properties, eq(properties.id, units.propertyId))
      .where(and(eq(paymentProofs.ownerId, a.ownerId), myProofs))
      .orderBy(paymentProofs.id),
    db
      .select({
        ...place,
        keys: maintenanceRequests.photoKeys,
        title: maintenanceRequests.title,
        by: maintenanceRequests.raisedByName,
        at: maintenanceRequests.createdAt,
      })
      .from(maintenanceRequests)
      .innerJoin(units, eq(units.id, maintenanceRequests.unitId))
      .innerJoin(properties, eq(properties.id, units.propertyId))
      .where(and(eq(properties.ownerId, a.ownerId), myRequests))
      .orderBy(maintenanceRequests.id),
    db
      .select({ ...place, key: requestComments.photoPath, title: maintenanceRequests.title, by: requestComments.authorName, at: requestComments.createdAt })
      .from(requestComments)
      .innerJoin(maintenanceRequests, eq(maintenanceRequests.id, requestComments.requestId))
      .innerJoin(units, eq(units.id, maintenanceRequests.unitId))
      .innerJoin(properties, eq(properties.id, units.propertyId))
      .where(and(eq(properties.ownerId, a.ownerId), isNotNull(requestComments.photoPath), myComments))
      .orderBy(requestComments.id),
    db
      .select({
        ...place,
        key: meterReadings.photoPath,
        kind: meterReadings.kind,
        reading: meterReadings.reading,
        by: meterReadings.recordedByName,
        readOn: meterReadings.readOn,
        at: meterReadings.createdAt,
      })
      .from(meterReadings)
      .innerJoin(units, eq(units.id, meterReadings.unitId))
      .innerJoin(properties, eq(properties.id, units.propertyId))
      .where(and(eq(properties.ownerId, a.ownerId), isNotNull(meterReadings.photoPath), myReadings))
      .orderBy(meterReadings.id),
    db
      .select({ key: peoplePhotos.photoKey, at: peoplePhotos.updatedAt, tenant: tenants.fullName, member: profiles.fullName })
      .from(peoplePhotos)
      .leftJoin(tenants, eq(tenants.id, peoplePhotos.tenantId))
      .leftJoin(profiles, eq(profiles.id, peoplePhotos.profileId))
      .where(and(eq(peoplePhotos.ownerId, a.ownerId), myFace))
      .orderBy(peoplePhotos.id),
  ]);

  const where = (r: { unit: string; property: string }) => [r.property, r.unit].filter(Boolean).join(" ");
  const found: Omit<PhotoExportItem, "url">[] = [
    ...proofs.map((p) => ({
      key: p.key,
      group: "payment-proofs" as const,
      date: p.paidOn,
      who: p.tenant,
      where: where(p),
      detail: `Rs ${p.batchAmount ?? p.amount}${p.utr ? ` UTR ${p.utr}` : ""}`,
    })),
    ...requests.flatMap((r) => r.keys.map((key) => ({ key, group: "requests" as const, date: dayIST(r.at), who: r.by, where: where(r), detail: r.title }))),
    ...comments.map((r) => ({
      key: r.key ?? "",
      group: "requests" as const,
      date: dayIST(r.at),
      who: r.by,
      where: where(r),
      detail: `${r.title} (update)`,
    })),
    ...readings.map((m) => ({
      key: m.key ?? "",
      group: "meters" as const,
      date: m.readOn ?? dayIST(m.at),
      who: m.by,
      where: where(m),
      detail: `${m.kind}${m.reading === null ? "" : ` ${m.reading}`}`,
    })),
    ...faces.map((f) => ({ key: f.key, group: "people" as const, date: dayIST(f.at), who: f.tenant ?? f.member ?? "", where: "", detail: "Profile photo" })),
  ].filter((p) => p.key);

  const urls = await signKeys(found.map((p) => p.key));
  return { items: found.map((p, i) => ({ ...p, url: urls[i] })) };
}
