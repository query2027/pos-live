import { sql } from "drizzle-orm";
import { boolean, check, doublePrecision, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

const now = () => new Date();

interface ChargeLine {
  kind: string;
  label: string;
  amount: number;
  rate?: number;
}
const createdAt = () => timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now);

export const users = pgTable(
  "users",
  {
    id: text().primaryKey(),
    email: text().notNull(),
    name: text().notNull().default(""),
    authId: text("auth_id").notNull(),
    createdAt: createdAt(),
    passwordChangedAt: timestamp("password_changed_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .$defaultFn(now),
    lastSignInAt: timestamp("last_sign_in_at", {
      withTimezone: true,
      mode: "date",
    }),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), index("users_auth_id_idx").on(t.authId)],
);

export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: createdAt(),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
    userAgent: text("user_agent").notNull().default(""),
    location: text().notNull().default(""),
  },
  (t) => [index("sessions_user_idx").on(t.userId), index("sessions_expires_idx").on(t.expiresAt)],
);

export const passwordResets = pgTable(
  "password_resets",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
  },
  (t) => [index("password_resets_user_idx").on(t.userId)],
);

export const profiles = pgTable(
  "profiles",
  {
    id: text().primaryKey(),
    role: text().notNull(),
    ownerId: text("owner_id").notNull(),
    fullName: text("full_name").notNull().default(""),
    email: text().notNull().default(""),
    phone: text().notNull().default(""),
    upiId: text("upi_id").notNull().default(""),
    electricityRate: integer("electricity_rate").notNull().default(800),
    waterRate: integer("water_rate").notNull().default(0),
    createdAt: createdAt(),
    pan: text().notNull().default(""),
    locale: text().notNull().default("en"),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [index("profiles_owner_idx").on(t.ownerId), check("profiles_role_check", sql`${t.role} in ('owner', 'staff', 'tenant')`)],
);

export const properties = pgTable(
  "properties",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    name: text().notNull(),
    address: text().notNull().default(""),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    electricityRate: integer("electricity_rate"),
    waterRate: integer("water_rate"),
    createdAt: createdAt(),
    nameKey: text("name_key"),
  },
  (t) => [index("properties_owner_idx").on(t.ownerId), uniqueIndex("properties_owner_name_key_uq").on(t.ownerId, t.nameKey)],
);

export const units = pgTable(
  "units",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    propertyId: integer("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    label: text().notNull(),
    type: text().notNull().default("2BHK"),
    baseRent: integer("base_rent").notNull().default(0),
    labelKey: text("label_key"),
  },
  (t) => [
    index("units_property_idx").on(t.propertyId),
    uniqueIndex("units_property_label_key_uq").on(t.propertyId, t.labelKey),
    check("units_base_rent_check", sql`${t.baseRent} >= 0`),
  ],
);

export const tenants = pgTable(
  "tenants",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    userId: text("user_id").references(() => profiles.id),
    fullName: text("full_name").notNull(),
    phone: text().notNull().default(""),
    email: text().notNull().default(""),
    idNote: text("id_note").notNull().default(""),
    emergencyContact: text("emergency_contact").notNull().default(""),
    moveInDate: text("move_in_date"),
    deposit: integer().notNull().default(0),
    createdAt: createdAt(),
    pan: text().notNull().default(""),
    clientKey: text("client_key"),
  },
  (t) => [index("tenants_user_idx").on(t.userId), index("tenants_owner_idx").on(t.ownerId), uniqueIndex("tenants_client_key_uq").on(t.clientKey)],
);

export const tenancies = pgTable(
  "tenancies",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    unitId: integer("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    tenantId: integer("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    rent: integer().notNull(),
    dueDay: integer("due_day").notNull().default(5),
    deposit: integer().notNull().default(0),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    status: text().notNull().default("active"),
    moveOutDate: text("move_out_date"),
    escalationType: text("escalation_type").notNull().default("none"),
    escalationValue: integer("escalation_value").notNull().default(0),
    escalationEveryMonths: integer("escalation_every_months").notNull().default(12),
    escalationRound: integer("escalation_round").notNull().default(1),
    nextEscalationDate: text("next_escalation_date"),
    lockInMonths: integer("lock_in_months").notNull().default(0),
    noticeDays: integer("notice_days").notNull().default(30),
    noticeGivenOn: text("notice_given_on"),
    rentGstRate: integer("rent_gst_rate").notNull().default(0),
  },
  (t) => [
    index("tenancies_unit_idx").on(t.unitId),
    index("tenancies_tenant_idx").on(t.tenantId),
    uniqueIndex("tenancies_active_unit_uq")
      .on(t.unitId)
      .where(sql`status = 'active'`),
    check("tenancies_status_check", sql`${t.status} in ('active', 'ended')`),
    check("tenancies_rent_check", sql`${t.rent} > 0`),
    check("tenancies_due_day_check", sql`${t.dueDay} between 1 and 28`),
    check("tenancies_escalation_type_check", sql`${t.escalationType} in ('none', 'percent', 'fixed')`),
    check("tenancies_escalation_value_check", sql`${t.escalationValue} between 0 and 1000000`),
    check("tenancies_escalation_every_check", sql`${t.escalationEveryMonths} between 1 and 60`),
    check("tenancies_escalation_round_check", sql`${t.escalationRound} in (1, 10, 50, 100)`),
    check("tenancies_lock_in_check", sql`${t.lockInMonths} between 0 and 120`),
    check("tenancies_notice_check", sql`${t.noticeDays} between 0 and 365`),
    check("tenancies_gst_check", sql`${t.rentGstRate} between 0 and 28`),
  ],
);

export const invites = pgTable(
  "invites",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    role: text().notNull(),
    unitId: integer("unit_id").references(() => units.id, {
      onDelete: "set null",
    }),
    tenantId: integer("tenant_id").references(() => tenants.id, {
      onDelete: "cascade",
    }),
    name: text().notNull().default(""),
    token: text().notNull(),
    pinHash: text("pin_hash").notNull(),
    attempts: integer().notNull().default(0),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    claimedBy: text("claimed_by").references(() => profiles.id),
    claimedAt: timestamp("claimed_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("invites_token_uq").on(t.token), index("invites_owner_idx").on(t.ownerId)],
);

export const charges = pgTable(
  "charges",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    tenancyId: integer("tenancy_id")
      .notNull()
      .references(() => tenancies.id, { onDelete: "cascade" }),
    month: text().notNull(),
    amount: integer().notNull(),
    dueDate: text("due_date").notNull(),
    status: text().notNull().default("due"),
    extra: integer().notNull().default(0),
    rentPart: integer("rent_part"),
    proratedDays: integer("prorated_days"),
    fees: integer().notNull().default(0),
    addons: integer().notNull().default(0),
    lines: jsonb().$type<ChargeLine[]>().notNull().default([]),
    other: integer().notNull().default(0),
  },
  (t) => [uniqueIndex("charges_tenancy_month_uq").on(t.tenancyId, t.month), check("charges_amount_check", sql`${t.amount} >= 0`)],
);

export const paymentBatches = pgTable(
  "payment_batches",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    tenancyId: integer("tenancy_id")
      .notNull()
      .references(() => tenancies.id, { onDelete: "cascade" }),
    clientKey: text("client_key").notNull(),
    amount: integer().notNull(),
    months: integer().notNull(),
    method: text().notNull(),
    utr: text().notNull().default(""),
    status: text().notNull().default("confirmed"),
    recordedBy: text("recorded_by").references(() => profiles.id),
    paidOn: text("paid_on").notNull(),
    note: text().notNull().default(""),
    voidReason: text("void_reason").notNull().default(""),
    voidedBy: text("voided_by").references(() => profiles.id),
    voidedAt: timestamp("voided_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("payment_batches_owner_key_uq").on(t.ownerId, t.clientKey),
    index("payment_batches_tenancy_idx").on(t.tenancyId),
    check("payment_batches_status_check", sql`${t.status} in ('pending', 'confirmed', 'rejected', 'void')`),
    check("payment_batches_method_check", sql`${t.method} in ('upi', 'cash', 'bank', 'cheque')`),
    check("payment_batches_amount_check", sql`${t.amount} > 0`),
    check("payment_batches_months_check", sql`${t.months} >= 1`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    chargeId: integer("charge_id")
      .notNull()
      .references(() => charges.id, { onDelete: "cascade" }),
    amount: integer().notNull(),
    method: text().notNull(),
    utr: text().notNull().default(""),
    status: text().notNull().default("confirmed"),
    recordedBy: text("recorded_by").references(() => profiles.id),
    paidOn: text("paid_on").notNull(),
    note: text().notNull().default(""),
    voidReason: text("void_reason").notNull().default(""),
    voidedBy: text("voided_by").references(() => profiles.id),
    voidedAt: timestamp("voided_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
    batchId: integer("batch_id").references(() => paymentBatches.id),
  },
  (t) => [
    index("payments_charge_idx").on(t.chargeId),
    index("payments_batch_idx").on(t.batchId),
    check("payments_status_check", sql`${t.status} in ('pending', 'confirmed', 'rejected', 'void')`),
    check("payments_method_check", sql`${t.method} in ('upi', 'cash', 'bank', 'cheque', 'credit')`),
    check("payments_amount_check", sql`${t.amount} > 0`),
  ],
);

export const maintenanceRequests = pgTable(
  "maintenance_requests",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    unitId: integer("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    raisedBy: text("raised_by").references(() => profiles.id),
    raisedByName: text("raised_by_name").notNull().default(""),
    title: text().notNull(),
    description: text().notNull().default(""),
    priority: text().notNull().default("medium"),
    status: text().notNull().default("open"),
    assignedTo: text("assigned_to").references(() => profiles.id),
    photoKeys: jsonb("photo_keys").$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
    clientKey: text("client_key"),
  },
  (t) => [
    uniqueIndex("maintenance_requests_client_key_uq").on(t.clientKey),
    index("maintenance_requests_unit_idx").on(t.unitId),
    check("maintenance_requests_status_check", sql`${t.status} in ('open', 'in_progress', 'done')`),
  ],
);

export const requestComments = pgTable(
  "request_comments",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    requestId: integer("request_id")
      .notNull()
      .references(() => maintenanceRequests.id, { onDelete: "cascade" }),
    authorId: text("author_id").references(() => profiles.id),
    authorName: text("author_name").notNull().default(""),
    body: text().notNull().default(""),
    photoPath: text("photo_path"),
    createdAt: createdAt(),
    clientKey: text("client_key"),
  },
  (t) => [index("request_comments_request_idx").on(t.requestId), uniqueIndex("request_comments_client_key_uq").on(t.clientKey)],
);

export const expenses = pgTable(
  "expenses",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    propertyId: integer("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    category: text().notNull(),
    amount: integer().notNull(),
    date: text().notNull(),
    note: text().notNull().default(""),
    submittedBy: text("submitted_by").references(() => profiles.id),
    approved: boolean().notNull().default(false),
    createdAt: createdAt(),
    clientKey: text("client_key"),
    recurringId: integer("recurring_id").references(() => recurringExpenses.id, { onDelete: "set null" }),
    period: text(),
  },
  (t) => [
    index("expenses_property_idx").on(t.propertyId),
    uniqueIndex("expenses_client_key_uq").on(t.clientKey),
    uniqueIndex("expenses_recurring_period_uq").on(t.recurringId, t.period),
  ],
);

export const recurringExpenses = pgTable(
  "recurring_expenses",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    propertyId: integer("property_id")
      .notNull()
      .references(() => properties.id, { onDelete: "cascade" }),
    category: text().notNull(),
    amount: integer().notNull(),
    frequency: text().notNull().default("monthly"),
    nextDate: text("next_date").notNull(),
    note: text().notNull().default(""),
    active: boolean().notNull().default(true),
    createdBy: text("created_by").references(() => profiles.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("recurring_expenses_owner_idx").on(t.ownerId),
    check("recurring_expenses_frequency_check", sql`${t.frequency} in ('monthly', 'quarterly', 'half_yearly', 'yearly')`),
    check("recurring_expenses_amount_check", sql`${t.amount} > 0`),
  ],
);

export const activityLog = pgTable(
  "activity_log",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    actorId: text("actor_id"),
    action: text().notNull(),
    entity: text().notNull(),
    entityId: text("entity_id"),
    createdAt: createdAt(),
  },
  (t) => [index("activity_log_actor_idx").on(t.actorId, t.createdAt), index("activity_log_entity_idx").on(t.entity, t.entityId, t.createdAt)],
);

export const meterReadings = pgTable(
  "meter_readings",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    unitId: integer("unit_id").references(() => units.id, {
      onDelete: "cascade",
    }),
    kind: text().notNull().default("electricity"),
    reading: doublePrecision(),
    previous: doublePrecision(),
    usage: doublePrecision(),
    rate: integer().notNull().default(0),
    amount: integer().notNull().default(0),
    confidence: doublePrecision(),
    photoPath: text("photo_path"),
    readOn: text("read_on"),
    chargeId: integer("charge_id").references(() => charges.id, {
      onDelete: "set null",
    }),
    recordedBy: text("recorded_by").references(() => profiles.id),
    recordedByName: text("recorded_by_name").notNull().default(""),
    status: text().notNull().default("approved"),
    flag: text().notNull().default(""),
    approvedBy: text("approved_by").references(() => profiles.id),
    approvedAt: timestamp("approved_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
    clientKey: text("client_key"),
  },
  (t) => [
    uniqueIndex("meter_readings_client_key_uq").on(t.clientKey),
    index("meter_readings_unit_idx").on(t.unitId, t.kind),
    check("meter_readings_status_check", sql`${t.status} in ('pending', 'approved')`),
    check("meter_readings_usage_check", sql`${t.usage} >= 0`),
    check("meter_readings_amount_check", sql`${t.amount} >= 0`),
  ],
);

export const documents = pgTable(
  "documents",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id").references(() => profiles.id),
    tenancyId: integer("tenancy_id").references(() => tenancies.id, {
      onDelete: "cascade",
    }),
    paymentId: integer("payment_id").references(() => payments.id, {
      onDelete: "cascade",
    }),
    kind: text().notNull(),
    number: text().notNull().default(""),
    path: text(),
    createdAt: createdAt(),
    batchId: integer("batch_id").references(() => paymentBatches.id),
  },
  (t) => [uniqueIndex("documents_payment_uq").on(t.paymentId), uniqueIndex("documents_batch_uq").on(t.batchId), index("documents_tenancy_idx").on(t.tenancyId)],
);

export const automations = pgTable(
  "automations",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id").references(() => profiles.id),
    name: text().notNull(),
    config: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    enabled: boolean().notNull().default(false),
  },
  (t) => [uniqueIndex("automations_owner_name_uq").on(t.ownerId, t.name)],
);

export const photoUploads = pgTable(
  "photo_uploads",
  {
    key: text().primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    uploadedBy: text("uploaded_by").references(() => profiles.id),
    createdAt: createdAt(),
  },
  (t) => [index("photo_uploads_owner_idx").on(t.ownerId)],
);

export const photoData = pgTable("photo_data", {
  key: text().primaryKey(),
  data: text().notNull(),
  size: integer().notNull(),
  createdAt: createdAt(),
});

export const peoplePhotos = pgTable(
  "people_photos",
  {
    id: text().primaryKey(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    profileId: text("profile_id").references(() => profiles.id, { onDelete: "cascade" }),
    tenantId: integer("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    photoKey: text("photo_key").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
  },
  (t) => [
    index("people_photos_owner_idx").on(t.ownerId),
    index("people_photos_profile_idx").on(t.profileId),
    index("people_photos_tenant_idx").on(t.tenantId),
    check("people_photos_one_person_check", sql`num_nonnulls(${t.profileId}, ${t.tenantId}) = 1`),
  ],
);

export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text().notNull(),
    bucket: text().notNull(),
    count: integer().notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex("rate_limits_key_bucket_uq").on(t.key, t.bucket), index("rate_limits_updated_idx").on(t.updatedAt)],
);

export const appSecrets = pgTable("app_secrets", {
  name: text().primaryKey(),
  value: text().notNull(),
  createdAt: createdAt(),
});

export const leaseTerms = pgTable(
  "lease_terms",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    tenancyId: integer("tenancy_id")
      .notNull()
      .references(() => tenancies.id, { onDelete: "cascade" }),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    rent: integer().notNull(),
    dueDay: integer("due_day").notNull(),
    deposit: integer().notNull().default(0),
    reason: text().notNull().default("initial"),
    note: text().notNull().default(""),
    createdBy: text("created_by").references(() => profiles.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("lease_terms_tenancy_idx").on(t.tenancyId, t.startDate),
    index("lease_terms_owner_idx").on(t.ownerId),
    check("lease_terms_reason_check", sql`${t.reason} in ('initial', 'renewal', 'revision')`),
    check("lease_terms_rent_check", sql`${t.rent} > 0`),
  ],
);

export const settlements = pgTable(
  "settlements",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    tenancyId: integer("tenancy_id")
      .notNull()
      .references(() => tenancies.id, { onDelete: "cascade" }),
    moveOutDate: text("move_out_date").notNull(),
    depositHeld: integer("deposit_held").notNull().default(0),
    outstandingRent: integer("outstanding_rent").notNull().default(0),
    pendingUtilities: integer("pending_utilities").notNull().default(0),
    advanceUnused: integer("advance_unused").notNull().default(0),
    refundAmount: integer("refund_amount").notNull().default(0),
    refundStatus: text("refund_status").notNull().default("pending"),
    refundMethod: text("refund_method").notNull().default(""),
    refundRef: text("refund_ref").notNull().default(""),
    refundPaidOn: text("refund_paid_on"),
    status: text().notNull().default("draft"),
    note: text().notNull().default(""),
    number: text().notNull().default(""),
    finalizedAt: timestamp("finalized_at", {
      withTimezone: true,
      mode: "date",
    }),
    finalizedBy: text("finalized_by").references(() => profiles.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("settlements_tenancy_uq").on(t.tenancyId),
    index("settlements_owner_idx").on(t.ownerId),
    check("settlements_status_check", sql`${t.status} in ('draft', 'final')`),
    check("settlements_refund_status_check", sql`${t.refundStatus} in ('pending', 'paid')`),
  ],
);

export const settlementDeductions = pgTable(
  "settlement_deductions",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    settlementId: integer("settlement_id")
      .notNull()
      .references(() => settlements.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    description: text().notNull().default(""),
    amount: integer().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("settlement_deductions_settlement_idx").on(t.settlementId),
    check("settlement_deductions_kind_check", sql`${t.kind} in ('damage', 'rent', 'utility', 'notice', 'other')`),
    check("settlement_deductions_amount_check", sql`${t.amount} > 0`),
  ],
);

export const chargeAdjustments = pgTable(
  "charge_adjustments",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    chargeId: integer("charge_id")
      .notNull()
      .references(() => charges.id, { onDelete: "cascade" }),
    kind: text().notNull().default("late_fee"),
    period: text().notNull(),
    amount: integer().notNull(),
    note: text().notNull().default(""),
    waivedAt: timestamp("waived_at", { withTimezone: true, mode: "date" }),
    waivedBy: text("waived_by").references(() => profiles.id),
    waiveReason: text("waive_reason").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("charge_adjustments_charge_kind_period_uq").on(t.chargeId, t.kind, t.period),
    index("charge_adjustments_owner_idx").on(t.ownerId),
    check("charge_adjustments_kind_check", sql`${t.kind} in ('late_fee', 'charge', 'discount')`),
    check("charge_adjustments_amount_check", sql`${t.amount} > 0`),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    recipientId: text("recipient_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    title: text().notNull(),
    body: text().notNull().default(""),
    url: text().notNull().default("/"),
    entity: text().notNull().default(""),
    entityId: text("entity_id"),
    dedupeKey: text("dedupe_key").notNull(),
    readAt: timestamp("read_at", { withTimezone: true, mode: "date" }),
    pushedAt: timestamp("pushed_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("notifications_dedupe_uq").on(t.dedupeKey),
    index("notifications_recipient_idx").on(t.recipientId, t.createdAt),
    index("notifications_owner_idx").on(t.ownerId),
  ],
);

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    userId: text("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    endpoint: text().notNull(),
    p256dh: text().notNull().default(""),
    auth: text().notNull().default(""),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint), index("push_subscriptions_user_idx").on(t.userId)],
);

export const paymentProofs = pgTable(
  "payment_proofs",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    paymentId: integer("payment_id")
      .notNull()
      .references(() => payments.id, { onDelete: "cascade" }),
    photoKey: text("photo_key").notNull(),
    uploadedBy: text("uploaded_by").references(() => profiles.id),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("payment_proofs_payment_uq").on(t.paymentId), index("payment_proofs_owner_idx").on(t.ownerId)],
);

export type RestorePhotoKind = "request" | "comment" | "meter" | "proof" | "tenant" | "owner";

export const restorePhotos = pgTable(
  "restore_photos",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    oldKey: text("old_key").notNull(),
    kind: text().$type<RestorePhotoKind>().notNull(),
    targetId: integer("target_id"),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    addedAt: timestamp("added_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
  },
  (t) => [
    index("restore_photos_owner_key_idx").on(t.ownerId, t.oldKey),
    check("restore_photos_kind_check", sql`${t.kind} in ('request', 'comment', 'meter', 'proof', 'tenant', 'owner')`),
  ],
);

export const syncStamps = pgTable("sync_stamps", {
  ownerId: text("owner_id")
    .primaryKey()
    .references(() => profiles.id, { onDelete: "cascade" }),
  version: integer().notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
});

export const insightCache = pgTable("insight_cache", {
  ownerId: text("owner_id")
    .primaryKey()
    .references(() => profiles.id, { onDelete: "cascade" }),
  day: text().notNull(),
  version: integer().notNull().default(0),
  data: jsonb().$type<unknown[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
});

export const tenancyAddons = pgTable(
  "tenancy_addons",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    tenancyId: integer("tenancy_id")
      .notNull()
      .references(() => tenancies.id, { onDelete: "cascade" }),
    kind: text().notNull().default("maintenance"),
    label: text().notNull().default(""),
    amount: integer().notNull(),
    gstRate: integer("gst_rate").notNull().default(0),
    fromMonth: text("from_month").notNull(),
    toMonth: text("to_month"),
    prorate: boolean().notNull().default(true),
    createdBy: text("created_by").references(() => profiles.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("tenancy_addons_tenancy_idx").on(t.tenancyId),
    index("tenancy_addons_owner_idx").on(t.ownerId),
    check("tenancy_addons_kind_check", sql`${t.kind} in ('maintenance', 'parking', 'furniture', 'internet', 'water', 'cleaning', 'other')`),
    check("tenancy_addons_amount_check", sql`${t.amount} > 0`),
    check("tenancy_addons_gst_check", sql`${t.gstRate} in (0, 5, 12, 18, 28)`),
  ],
);

export const tenancyCredits = pgTable(
  "tenancy_credits",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    tenancyId: integer("tenancy_id")
      .notNull()
      .references(() => tenancies.id, { onDelete: "cascade" }),
    amount: integer().notNull(),
    kind: text().notNull(),
    paymentId: integer("payment_id").references(() => payments.id, {
      onDelete: "set null",
    }),
    method: text().notNull().default(""),
    ref: text().notNull().default(""),
    date: text().notNull(),
    note: text().notNull().default(""),
    createdBy: text("created_by").references(() => profiles.id),
    createdAt: createdAt(),
    clientKey: text("client_key"),
  },
  (t) => [
    index("tenancy_credits_tenancy_idx").on(t.tenancyId),
    index("tenancy_credits_owner_idx").on(t.ownerId),
    uniqueIndex("tenancy_credits_client_key_uq").on(t.clientKey),
    check("tenancy_credits_kind_check", sql`${t.kind} in ('advance', 'applied', 'reversal', 'refund', 'adjustment')`),
    check("tenancy_credits_amount_check", sql`${t.amount} <> 0`),
  ],
);

export const collectionNotes = pgTable(
  "collection_notes",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    chargeId: integer("charge_id")
      .notNull()
      .references(() => charges.id, { onDelete: "cascade" }),
    kind: text().notNull().default("note"),
    note: text().notNull().default(""),
    promiseOn: text("promise_on"),
    promiseAmount: integer("promise_amount"),
    followUpOn: text("follow_up_on"),
    createdBy: text("created_by").references(() => profiles.id),
    createdAt: createdAt(),
  },
  (t) => [
    index("collection_notes_charge_idx").on(t.chargeId),
    index("collection_notes_owner_idx").on(t.ownerId, t.createdAt),
    check("collection_notes_kind_check", sql`${t.kind} in ('promise', 'call', 'no_answer', 'visit', 'note', 'snooze')`),
    check("collection_notes_promise_check", sql`${t.kind} <> 'promise' or ${t.promiseOn} is not null`),
    check("collection_notes_amount_check", sql`${t.promiseAmount} is null or ${t.promiseAmount} > 0`),
  ],
);

export const unitReceipts = pgTable(
  "unit_receipts",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    unitId: integer("unit_id")
      .notNull()
      .references(() => units.id, { onDelete: "cascade" }),
    tenancyId: integer("tenancy_id").references(() => tenancies.id, { onDelete: "set null" }),
    purpose: text().notNull(),
    amount: integer().notNull(),
    method: text().notNull(),
    utr: text().notNull().default(""),
    ref: text().notNull().default(""),
    paidOn: text("paid_on").notNull(),
    note: text().notNull().default(""),
    status: text().notNull().default("confirmed"),
    recordedBy: text("recorded_by").references(() => profiles.id),
    voidReason: text("void_reason").notNull().default(""),
    voidedBy: text("voided_by").references(() => profiles.id),
    voidedAt: timestamp("voided_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
  },
  (t) => [
    index("unit_receipts_unit_idx").on(t.unitId),
    index("unit_receipts_owner_idx").on(t.ownerId, t.paidOn),
    check("unit_receipts_purpose_check", sql`${t.purpose} in ('deposit', 'maintenance', 'other')`),
    check("unit_receipts_method_check", sql`${t.method} in ('upi', 'cash', 'bank', 'cheque')`),
    check("unit_receipts_status_check", sql`${t.status} in ('confirmed', 'void')`),
    check("unit_receipts_amount_check", sql`${t.amount} > 0`),
  ],
);

export const clientErrors = pgTable(
  "client_errors",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    kind: text().notNull(),
    message: text().notNull().default(""),
    stack: text().notNull().default(""),
    path: text().notNull().default(""),
    release: text().notNull().default(""),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("client_errors_created_idx").on(t.createdAt), check("client_errors_kind_check", sql`${t.kind} in ('boundary', 'error', 'rejection')`)],
);

export const feedback = pgTable(
  "feedback",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    userId: text("user_id"),
    ownerId: text("owner_id"),
    role: text().notNull().default(""),
    message: text().notNull(),
    release: text().notNull().default(""),
    userAgent: text("user_agent").notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index("feedback_created_idx").on(t.createdAt), index("feedback_user_idx").on(t.userId)],
);

export const accountDeletions = pgTable(
  "account_deletions",
  {
    userId: text("user_id").primaryKey(),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" }).notNull().$defaultFn(now),
    dueAt: timestamp("due_at", { withTimezone: true, mode: "date" }).notNull(),
    attempts: integer().notNull().default(0),
    lastError: text("last_error").notNull().default(""),
    authId: text("auth_id").notNull().default(""),
  },
  (t) => [index("account_deletions_due_idx").on(t.dueAt)],
);

export const deletionRequests = pgTable(
  "deletion_requests",
  {
    id: integer().primaryKey().generatedByDefaultAsIdentity(),
    requesterId: text("requester_id")
      .notNull()
      .references(() => profiles.id),
    ownerId: text("owner_id")
      .notNull()
      .references(() => profiles.id),
    role: text().notNull(),
    status: text().notNull().default("pending"),
    reason: text().notNull().default(""),
    createdAt: createdAt(),
    decidedAt: timestamp("decided_at", { withTimezone: true, mode: "date" }),
    decidedBy: text("decided_by"),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [
    index("deletion_requests_owner_idx").on(t.ownerId, t.status),
    index("deletion_requests_requester_idx").on(t.requesterId, t.createdAt),
    uniqueIndex("deletion_requests_open_uq")
      .on(t.requesterId)
      .where(sql`status = 'pending'`),
    check("deletion_requests_status_check", sql`${t.status} in ('pending', 'approved', 'declined', 'cancelled')`),
    check("deletion_requests_role_check", sql`${t.role} in ('staff', 'tenant')`),
  ],
);
