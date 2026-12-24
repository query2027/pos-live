import { and, count, eq, getTableColumns, getTableName, inArray, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import {
  automations,
  chargeAdjustments,
  charges,
  db,
  documents,
  expenses,
  leaseTerms,
  maintenanceRequests,
  meterReadings,
  paymentBatches,
  payments,
  photoUploads,
  profiles,
  properties,
  recurringExpenses,
  requestComments,
  restorePhotos,
  collectionNotes,
  unitReceipts,
  settlementDeductions,
  settlements,
  tenancies,
  tenancyAddons,
  tenancyCredits,
  tenants,
  transaction,
  units,
  type RestorePhotoKind,
} from "../db/index.ts";
import { isPhotoKey } from "../core/util.ts";
import { linkPhoto } from "./photoRestore.ts";
import { isoDate, isoMonth, normalizeUpiId } from "../../shared/validate.ts";
import { logError } from "../core/log.ts";

type Row = Record<string, unknown>;

export class RestoreError extends Error {}

export async function workspaceIsEmpty(ownerId: string): Promise<boolean> {
  const [[p], [t]] = await db.batch([
    db.select({ n: count() }).from(properties).where(eq(properties.ownerId, ownerId)),
    db.select({ n: count() }).from(tenants).where(eq(tenants.ownerId, ownerId)),
  ]);
  return (p?.n ?? 0) === 0 && (t?.n ?? 0) === 0;
}

type TableKey =
  | "properties"
  | "units"
  | "tenants"
  | "tenancies"
  | "leaseTerms"
  | "charges"
  | "chargeAdjustments"
  | "paymentBatches"
  | "payments"
  | "recurringExpenses"
  | "expenses"
  | "maintenanceRequests"
  | "requestComments"
  | "meterReadings"
  | "documents"
  | "settlements"
  | "settlementDeductions"
  | "automations"
  | "tenancyAddons"
  | "tenancyCredits"
  | "collectionNotes"
  | "unitReceipts";
type Ref = "owner" | "person" | "clear" | "photo" | "photos" | { to: TableKey; optional?: boolean };

const SPECS: Record<TableKey, { table: PgTable; refs: Record<string, Ref> }> = {
  properties: { table: properties, refs: { ownerId: "owner" } },
  units: { table: units, refs: { propertyId: { to: "properties" } } },
  tenants: {
    table: tenants,
    refs: { ownerId: "owner", userId: "clear", clientKey: "clear" },
  },
  tenancies: {
    table: tenancies,
    refs: { unitId: { to: "units" }, tenantId: { to: "tenants" } },
  },
  leaseTerms: {
    table: leaseTerms,
    refs: {
      ownerId: "owner",
      tenancyId: { to: "tenancies" },
      createdBy: "person",
    },
  },
  charges: { table: charges, refs: { tenancyId: { to: "tenancies" } } },
  chargeAdjustments: {
    table: chargeAdjustments,
    refs: { ownerId: "owner", chargeId: { to: "charges" }, waivedBy: "person" },
  },
  paymentBatches: {
    table: paymentBatches,
    refs: {
      ownerId: "owner",
      tenancyId: { to: "tenancies" },
      recordedBy: "person",
      voidedBy: "person",
    },
  },
  payments: {
    table: payments,
    refs: {
      chargeId: { to: "charges" },
      batchId: { to: "paymentBatches", optional: true },
      recordedBy: "person",
      voidedBy: "person",
    },
  },
  recurringExpenses: {
    table: recurringExpenses,
    refs: {
      ownerId: "owner",
      propertyId: { to: "properties" },
      createdBy: "person",
    },
  },
  expenses: {
    table: expenses,
    refs: {
      propertyId: { to: "properties" },
      submittedBy: "person",
      recurringId: { to: "recurringExpenses", optional: true },
      clientKey: "clear",
    },
  },
  maintenanceRequests: {
    table: maintenanceRequests,
    refs: {
      unitId: { to: "units" },
      raisedBy: "person",
      assignedTo: "person",
      photoKeys: "photos",
      clientKey: "clear",
    },
  },
  requestComments: {
    table: requestComments,
    refs: {
      requestId: { to: "maintenanceRequests" },
      authorId: "person",
      photoPath: "photo",
      clientKey: "clear",
    },
  },
  meterReadings: {
    table: meterReadings,
    refs: {
      unitId: { to: "units", optional: true },
      chargeId: { to: "charges", optional: true },
      recordedBy: "person",
      approvedBy: "person",
      photoPath: "photo",
      clientKey: "clear",
    },
  },
  documents: {
    table: documents,
    refs: {
      ownerId: "owner",
      tenancyId: { to: "tenancies", optional: true },
      paymentId: { to: "payments", optional: true },
      batchId: { to: "paymentBatches", optional: true },
    },
  },
  settlements: {
    table: settlements,
    refs: {
      ownerId: "owner",
      tenancyId: { to: "tenancies" },
      finalizedBy: "person",
    },
  },
  settlementDeductions: {
    table: settlementDeductions,
    refs: { settlementId: { to: "settlements" } },
  },
  automations: { table: automations, refs: { ownerId: "owner" } },
  tenancyAddons: {
    table: tenancyAddons,
    refs: {
      ownerId: "owner",
      tenancyId: { to: "tenancies" },
      createdBy: "person",
    },
  },
  tenancyCredits: {
    table: tenancyCredits,
    refs: {
      ownerId: "owner",
      tenancyId: { to: "tenancies" },
      paymentId: { to: "payments", optional: true },
      createdBy: "person",
      clientKey: "clear",
    },
  },
  collectionNotes: {
    table: collectionNotes,
    refs: {
      ownerId: "owner",
      chargeId: { to: "charges" },
      createdBy: "person",
    },
  },
  unitReceipts: {
    table: unitReceipts,
    refs: {
      ownerId: "owner",
      unitId: { to: "units" },
      tenancyId: { to: "tenancies", optional: true },
      recordedBy: "person",
      voidedBy: "person",
    },
  },
};

const ORDER = Object.keys(SPECS) as TableKey[];

const MAX_ROWS = 25_000;
const MAX_TEXT = 20_000;
const MAX_CHUNK_ROWS = 40;
const MAX_CHUNK_CHARS = 40_000;

type RestoreCounts = Record<TableKey, number>;

function readBackup(doc: unknown): {
  owner: Row;
  rows: Record<TableKey, Row[]>;
  proofs: Row[];
  faces: Row[];
} {
  if (!doc || typeof doc !== "object") throw new RestoreError("This file isn't a pOS backup.");
  const d = doc as Row;
  if (d.app !== "pOS") throw new RestoreError("This file isn't a pOS backup.");
  if (d.version !== 1) throw new RestoreError("This backup was made by a newer version of pOS. Update the app first.");
  if (!d.owner || typeof d.owner !== "object" || typeof (d.owner as Row).id !== "string")
    throw new RestoreError("This backup has no owner, so it can't be restored.");
  const rows = {} as Record<TableKey, Row[]>;
  let total = 0;
  for (const key of ORDER) {
    const list = d[key] ?? [];
    if (!Array.isArray(list) || list.some((r) => !r || typeof r !== "object" || Array.isArray(r)))
      throw new RestoreError(`The backup's ${key} list is damaged.`);
    rows[key] = list as Row[];
    total += list.length;
  }
  if (total > MAX_ROWS) throw new RestoreError("This backup is too large to restore in the app.");
  const extra = (v: unknown) => (Array.isArray(v) ? v.filter((r): r is Row => !!r && typeof r === "object" && !Array.isArray(r)).slice(0, MAX_ROWS) : []);
  return { owner: d.owner as Row, rows, proofs: extra(d.paymentProofs), faces: extra(d.peoplePhotos) };
}

interface BackupPhoto {
  kind: RestorePhotoKind;
  key: string;
  target: number | null;
  details: Row;
  addedAt: Date;
}

const PHOTO_TABLE: Record<Exclude<RestorePhotoKind, "owner">, TableKey> = {
  request: "maintenanceRequests",
  comment: "requestComments",
  meter: "meterReadings",
  proof: "payments",
  tenant: "tenants",
};
const PHOTOS_PER_REQUEST = 6;
const IN_ROW = new Set<RestorePhotoKind>(["request", "comment", "meter"]);

function proofDetails(v: unknown): Row {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const json = JSON.stringify(v);
  return json.length > MAX_TEXT || json.includes("\\u0000") ? {} : (v as Row);
}

function backupPhotos({ owner, rows, proofs, faces }: ReturnType<typeof readBackup>): BackupPhoto[] {
  const out: BackupPhoto[] = [];
  const add = (kind: RestorePhotoKind, key: unknown, target: unknown, details: Row = {}, at?: unknown) => {
    if (typeof key !== "string" || !isPhotoKey(key) || (kind !== "owner" && typeof target !== "number")) return;
    const addedAt = new Date(typeof at === "string" ? at : Date.now());
    out.push({ kind, key, target: kind === "owner" ? null : (target as number), details, addedAt: Number.isNaN(addedAt.getTime()) ? new Date() : addedAt });
  };
  for (const p of proofs) add("proof", p.photoKey, p.paymentId, proofDetails(p.details), p.createdAt);
  for (const r of rows.maintenanceRequests) if (Array.isArray(r.photoKeys)) for (const k of r.photoKeys.slice(0, PHOTOS_PER_REQUEST)) add("request", k, r.id);
  for (const r of rows.requestComments) add("comment", r.photoPath, r.id);
  for (const r of rows.meterReadings) add("meter", r.photoPath, r.id);
  const ofProfile = new Map(faces.filter((f) => typeof f.profileId === "string").map((f) => [f.profileId, f.photoKey]));
  const ofTenant = new Map(faces.filter((f) => typeof f.tenantId === "number").map((f) => [f.tenantId, f.photoKey]));
  add("owner", ofProfile.get(owner.id), null);
  for (const r of rows.tenants) add("tenant", (r.userId ? ofProfile.get(r.userId) : undefined) ?? ofTenant.get(r.id), r.id);
  return out;
}

async function photosAlreadyHere(ownerId: string, keys: string[]): Promise<Set<string>> {
  const here = new Set<string>();
  for (let i = 0; i < keys.length; i += 1000) {
    const found = await db
      .select({ key: photoUploads.key })
      .from(photoUploads)
      .where(and(inArray(photoUploads.key, keys.slice(i, i + 1000)), eq(photoUploads.ownerId, ownerId)));
    for (const r of found) here.add(r.key);
  }
  return here;
}

type Col = {
  columnType: string;
  notNull: boolean;
  hasDefault: boolean;
  name: string;
};

const DAY_COLUMNS = new Set([
  "move_in_date",
  "start_date",
  "end_date",
  "move_out_date",
  "next_escalation_date",
  "notice_given_on",
  "due_date",
  "paid_on",
  "date",
  "next_date",
  "read_on",
  "refund_paid_on",
  "promise_on",
  "follow_up_on",
]);
const MONTH_COLUMNS = new Set(["month", "from_month", "to_month"]);
const yearOk = (v: string) => v >= "1900" && v < "2200";

function backupDay(v: string): string | null {
  const day = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/.test(v) ? v.slice(0, 10) : v;
  return isoDate(day) && yearOk(day) ? day : null;
}
const backupMonth = (v: string): string | null => (isoMonth(v) && yearOk(v) ? v : null);

const SKIP = Symbol("skip");

const throwIt = (e: Error): never => {
  throw e;
};

function columnValue(key: TableKey, col: Col, v: unknown): unknown {
  const bad = () => new RestoreError(`The backup has an unexpected value in ${key}.${col.name}.`);
  if (v === undefined && col.hasDefault) return SKIP;
  if (v === null || v === undefined) {
    if (col.notNull) throw bad();
    return null;
  }
  switch (col.columnType) {
    case "PgInteger":
      if (typeof v !== "number" || !Number.isSafeInteger(v) || Math.abs(v) > 2_147_483_647) throw bad();
      return v;
    case "PgDoublePrecision":
      if (typeof v !== "number" || !Number.isFinite(v)) throw bad();
      return v;
    case "PgBoolean":
      if (typeof v !== "boolean") throw bad();
      return v;
    case "PgTimestamp": {
      const t = typeof v === "string" || typeof v === "number" ? new Date(v) : null;
      if (!t || Number.isNaN(t.getTime())) throw bad();
      return t;
    }
    case "PgJsonb": {
      if (typeof v !== "object") throw bad();
      const json = JSON.stringify(v);
      if (json.length > MAX_TEXT || json.includes("\\u0000")) throw bad();
      return v;
    }
    case "PgText": {
      if (typeof v !== "string" || v.length > MAX_TEXT) throw bad();
      const text = v.replace(/\u0000/g, "");
      if (DAY_COLUMNS.has(col.name)) {
        if (text === "" && !col.notNull) return null;
        return backupDay(text) ?? throwIt(bad());
      }
      if (MONTH_COLUMNS.has(col.name)) {
        if (text === "" && !col.notNull) return null;
        return backupMonth(text) ?? throwIt(bad());
      }
      return text;
    }
    default:
      throw bad();
  }
}

async function reserveIds(table: PgTable, n: number): Promise<number[]> {
  if (!n) return [];
  const name = getTableName(table);
  const t = sql.identifier(name);
  await db.run(sql`select setval(pg_get_serial_sequence(${name}, 'id'), m)
    from (select max(id) as m from ${t}) s
    where m > coalesce(pg_sequence_last_value(pg_get_serial_sequence(${name}, 'id')::regclass), 0)`);
  const rows = await db.all<{ id: number }>(sql`select nextval(pg_get_serial_sequence(${name}, 'id'))::int as id from generate_series(1, ${n}::int)`);
  return rows.map((r) => Number(r.id));
}

function chunks(rows: Row[]): Row[][] {
  const out: Row[][] = [];
  let cur: Row[] = [];
  let size = 0;
  for (const r of rows) {
    const s = JSON.stringify(r).length;
    if (cur.length && (cur.length >= MAX_CHUNK_ROWS || size + s > MAX_CHUNK_CHARS)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(r);
    size += s;
  }
  if (cur.length) out.push(cur);
  return out;
}

export async function restoreBackup(ownerId: string, doc: unknown): Promise<{ counts: RestoreCounts; photos: number }> {
  const backup = readBackup(doc);
  const { owner, rows } = backup;
  if (!(await workspaceIsEmpty(ownerId))) throw new RestoreError("Restore only works in an empty account. This account already has properties or tenants.");
  const backupOwner = owner.id as string;

  const photos = backupPhotos(backup);
  const kept = await photosAlreadyHere(ownerId, [...new Set(photos.map((p) => p.key))]);

  for (const k of ORDER) {
    const seen = new Set<number>();
    for (const r of rows[k]) {
      if (typeof r.id !== "number" || !Number.isSafeInteger(r.id) || seen.has(r.id))
        throw new RestoreError(`The backup's ${k} list has a missing or repeated id.`);
      seen.add(r.id);
    }
  }

  const lateFees = new Map<number, number>();
  const others = new Map<number, number>();
  for (const a of rows.chargeAdjustments) {
    if (a.waivedAt != null || typeof a.chargeId !== "number" || typeof a.amount !== "number") continue;
    const kind = a.kind ?? "late_fee";
    if (kind === "late_fee") lateFees.set(a.chargeId, (lateFees.get(a.chargeId) ?? 0) + a.amount);
    else if (kind === "charge") others.set(a.chargeId, (others.get(a.chargeId) ?? 0) + a.amount);
    else if (kind === "discount") others.set(a.chargeId, (others.get(a.chargeId) ?? 0) - a.amount);
  }

  const backupOwnerSettings = owner;
  const counts = {} as RestoreCounts;
  const waiting = new Set<string>();
  try {
    await transaction(async () => {
      await db.run(sql`select 1 from ${profiles} where ${profiles.id} = ${ownerId} for update`);
      if (!(await workspaceIsEmpty(ownerId))) throw new RestoreError("Restore only works in an empty account. This account already has properties or tenants.");
      const ids = {} as Record<TableKey, Map<number, number>>;
      for (const k of ORDER) {
        const fresh = await reserveIds(SPECS[k].table, rows[k].length);
        ids[k] = new Map(rows[k].map((r, i) => [r.id as number, fresh[i]]));
      }

      for (const k of ORDER) {
        const { table, refs } = SPECS[k];
        const cols = getTableColumns(table) as unknown as Record<string, Col>;
        const out: Row[] = rows[k].map((src) => {
          const row: Row = {};
          for (const [field, col] of Object.entries(cols)) {
            const ref = refs[field];
            const v = src[field];
            if (field === "id") row.id = ids[k].get(v as number);
            else if (!ref) {
              const value = columnValue(k, col, v);
              if (value !== SKIP) row[field] = value;
            } else if (ref === "owner") row[field] = ownerId;
            else if (ref === "person") row[field] = v === backupOwner ? ownerId : null;
            else if (ref === "clear") row[field] = null;
            else if (ref === "photo") row[field] = typeof v === "string" && kept.has(v) ? v : null;
            else if (ref === "photos") row[field] = Array.isArray(v) ? v.filter((x) => kept.has(x)) : [];
            else if (v === null || v === undefined) {
              if (!ref.optional) throw new RestoreError(`The backup's ${k} list has a row without its ${ref.to} link.`);
              row[field] = null;
            } else {
              const to = ids[ref.to].get(v as number);
              if (to === undefined) throw new RestoreError(`The backup's ${k} list points at a missing ${ref.to} row.`);
              row[field] = to;
            }
          }
          if (k === "charges") {
            const f = lateFees.get(src.id as number) ?? 0;
            const o = others.get(src.id as number) ?? 0;
            row.amount = (row.amount as number) - f - o;
            row.fees = ((row.fees as number | undefined) ?? 0) - f;
            row.other = ((row.other as number | undefined) ?? 0) - o;
            if ((row.amount as number) < 0 || (row.fees as number) < 0) throw new RestoreError("The backup's late fees don't add up.");
          }
          return row;
        });
        counts[k] = out.length;
        if (k === "automations") await db.delete(automations).where(eq(automations.ownerId, ownerId));
        for (const part of chunks(out)) await db.insert(table).values(part as never);
      }
      await restoreOwnerSettings(ownerId, backupOwnerSettings);

      await db.delete(restorePhotos).where(eq(restorePhotos.ownerId, ownerId));
      const later: (typeof restorePhotos.$inferInsert)[] = [];
      for (const p of photos) {
        const targetId = p.kind === "owner" ? null : ids[PHOTO_TABLE[p.kind]].get(p.target as number);
        if (targetId === undefined) continue;
        const link = { kind: p.kind, targetId, details: p.details, addedAt: p.addedAt };
        if (!kept.has(p.key)) {
          later.push({ ...link, ownerId, oldKey: p.key });
          waiting.add(p.key);
        } else if (!IN_ROW.has(p.kind)) await linkPhoto(ownerId, ownerId, p.key, link);
      }
      for (const part of chunks(later as unknown as Row[])) await db.insert(restorePhotos).values(part as never);
    });
  } catch (e) {
    if (e instanceof RestoreError) throw e;
    logError("restore failed", e);
    const msg = String((e as Error)?.message ?? e) + String((e as { cause?: unknown })?.cause ?? "");
    if (msg.includes("pos:payment")) throw new RestoreError("The backup's payments don't add up, so nothing was restored.");
    if (msg.includes("pos:credit") || msg.includes("pos:discount")) throw new RestoreError("The backup's balances don't add up, so nothing was restored.");
    if (/duplicate key|unique constraint/i.test(msg))
      throw new RestoreError("Something changed in the account while restoring. Nothing was restored; try again.");
    throw new RestoreError("This backup couldn't be restored. Nothing was changed.");
  }
  return { counts, photos: waiting.size };
}

async function restoreOwnerSettings(ownerId: string, owner: Row) {
  const rate = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= 1_000_000 ? v : null);
  const [me] = await db.select().from(profiles).where(eq(profiles.id, ownerId));
  const set: Partial<typeof profiles.$inferInsert> = {};
  const upi = normalizeUpiId(owner.upiId);
  if (me && !me.upiId && upi.ok && upi.value) set.upiId = upi.value;
  if (me && !me.pan && typeof owner.pan === "string" && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(owner.pan)) set.pan = owner.pan;
  if (rate(owner.electricityRate) !== null) set.electricityRate = rate(owner.electricityRate)!;
  if (rate(owner.waterRate) !== null) set.waterRate = rate(owner.waterRate)!;
  if (Object.keys(set).length) await db.update(profiles).set(set).where(eq(profiles.id, ownerId));
}
