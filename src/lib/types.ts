export type ChargeStatus = "upcoming" | "due" | "partial" | "awaiting" | "paid" | "overdue";

export interface Payment {
  id: number;
  amount: number;
  method: "upi" | "cash" | "bank" | string;
  utr: string;
  status: "pending" | "confirmed" | "rejected" | "void" | string;
  paidOn: string;
  note: string;
  createdAt: string;
  voidReason?: string;
  voidedAt?: string | null;
  batchId?: number | null;
  batch?: PaymentBatchInfo | null;
  proofUrl?: string | null;
  duplicateUtrOn?: string | null;
}

interface PaymentBatchInfo {
  id: number;
  amount: number;
  months: number;
  from: string;
  to: string;
  status: "pending" | "confirmed" | "rejected" | "void" | string;
}

export interface PayPlanMonth {
  chargeId: number | null;
  month: string;
  dueDate: string;
  amount: number;
  extra: number;
  paid: number;
  balance: number;
  advance: boolean;
}
interface PayPlanLine extends PayPlanMonth {
  applied: number;
  balanceAfter: number;
}
export interface PayPlanResponse {
  tenancyId: number;
  current: string;
  maxMonthsAhead: number;
  months: PayPlanMonth[];
  max: number;
  awaiting: number;
  plan: { lines: PayPlanLine[]; total: number } | null;
  error: string | null;
  payee: { name: string; upiId: string; phone: string } | null;
}
export interface RecordPaymentResult {
  ok: true;
  batchId: number;
  paymentId: number;
  paymentIds: number[];
  amount: number;
  months: number;
  status: string;
  duplicate: boolean;
  lines?: {
    month: string;
    applied: number;
    balanceAfter: number;
    advance: boolean;
  }[];
}

export interface LedgerRow {
  id: number;
  month: string;
  amount: number;
  dueDate: string;
  status: ChargeStatus;
  extra?: number;
  fees?: number;
  rentPart?: number | null;
  proratedDays?: number | null;
  paid: number;
  pending: number;
  balance: number;
  overdue: boolean;
  tenancyId: number;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitId: number;
  unitLabel: string;
  propertyId: number;
  propertyName: string;
  payments: Payment[];
  followUp?: FollowUp | null;
}

export type FollowKind = "promise" | "call" | "no_answer" | "visit" | "note" | "snooze";
type FollowState = "broken" | "promised" | "follow_up" | "waiting" | null;
export interface FollowUp {
  state: FollowState;
  promiseOn: string | null;
  promiseAmount: number | null;
  followUpOn: string | null;
  lastKind: FollowKind | "remind" | null;
  lastNote: string;
  lastAt: string | null;
  remindedAt: string | null;
  count: number;
  broken: number;
}
interface FollowNote {
  id: number;
  chargeId: number;
  kind: FollowKind;
  note: string;
  promiseOn: string | null;
  promiseAmount: number | null;
  followUpOn: string | null;
  createdAt: string;
  byName: string;
}
export interface FollowUpsResponse {
  notes: FollowNote[];
  summary: FollowUp | null;
}
export type RoundReason = "broken" | "promise_today" | "follow_up" | "overdue" | "due_today" | "due_soon";
export interface RoundResponse {
  today: string;
  queue: (LedgerRow & { reason: RoundReason; followUp: FollowUp | null })[];
  later: (LedgerRow & { followUp: FollowUp })[];
  done: {
    collected: number;
    payments: number;
    reminded: number;
    promises: number;
    calls: number;
    noAnswer: number;
    snoozed: number;
    notes: number;
    touched: number;
  };
}

interface SlimCharge {
  id: number;
  month: string;
  amount: number;
  balance: number;
  pending: number;
  status: ChargeStatus;
  dueDate: string;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
  propertyName: string;
  overdue?: boolean;
  followUp?: FollowUp | null;
}

export interface Dashboard {
  round?: {
    count: number;
    tenants?: number;
    amount: number;
    broken: number;
    promisedToday: number;
    onHold: number;
  };
  month: string;
  today: string;
  due: number;
  collected: number;
  outstanding: number;
  occupied: number;
  totalUnits: number;
  overdue: SlimCharge[];
  awaiting: SlimCharge[];
  advance?: number;
  openRequests: {
    id: number;
    title: string;
    status: string;
    priority: string;
    unitLabel: string;
  }[];
  openRequestCount: number;
  pendingExpenseCount: number;
  leasesEnding: {
    tenancyId: number;
    tenantId: number;
    tenantName: string;
    unitLabel: string;
    endDate: string;
    holdover?: boolean;
  }[];
  hasProperties: boolean;
}

export interface LedgerResponse {
  rows: LedgerRow[];
  months: string[];
  properties: { id: number; name: string }[];
}
export interface ChargeResponse {
  charge: LedgerRow;
  payee: { name: string; upiId: string };
}

export interface WorkspaceUnit {
  id: number;
  label: string;
  type: string;
  baseRent: number;
  tenancy: {
    id: number;
    tenantId: number;
    tenantName: string;
    tenantPhone: string;
    rent?: number;
    endDate: string | null;
  } | null;
}
export interface WorkspaceProperty {
  id: number;
  name: string;
  address: string;
  units: WorkspaceUnit[];
}
export interface WorkspaceResponse {
  properties: WorkspaceProperty[];
}

export interface TenantListItem {
  id: number;
  fullName: string;
  phone: string;
  linked: boolean;
  unitLabel: string;
  propertyName: string;
  active: boolean;
  rent?: number;
  balance?: number;
  overdue?: boolean;
  awaiting?: boolean;
}

export interface TenantDetailResponse {
  tenant: {
    id: number;
    fullName: string;
    phone: string;
    email: string;
    idNote: string;
    emergencyContact: string;
    moveInDate: string | null;
    deposit?: number;
    linked: boolean;
  };
  tenancies: {
    id: number;
    unitId: number;
    unitLabel: string;
    propertyName: string;
    rent?: number;
    dueDay: number;
    deposit?: number;
    startDate: string;
    endDate: string | null;
    moveOutDate?: string | null;
    status: "active" | "ended" | string;
    state?: LeaseState;
  }[];
  ledger: LedgerRow[] | null;
  requests: {
    id: number;
    title: string;
    status: string;
    priority: string;
    createdAt: string;
  }[];
  pendingInvite: { id: number; token: string; expiresAt: string } | null;
}

export interface TenantHome {
  tenant: {
    id: number;
    fullName: string;
    phone: string;
    email: string;
    emergencyContact: string;
    moveInDate: string | null;
  } | null;
  tenancy: {
    id: number;
    rent: number;
    dueDay: number;
    deposit: number;
    startDate: string;
    endDate: string | null;
    status: string;
  } | null;
  unit: { id: number; label: string; type: string } | null;
  property: { name: string; address: string } | null;
  payee: { name: string; upiId: string; phone: string };
  outstanding: LedgerRow[];
  advance?: LedgerRow[];
  ledger: LedgerRow[];
  today: string;
}

export type RequestStatus = "open" | "in_progress" | "done";
export type Priority = "low" | "medium" | "high";
export interface RequestListItem {
  id: number;
  title: string;
  status: RequestStatus;
  priority: Priority;
  unitLabel: string;
  propertyName: string;
  raisedByName: string;
  assignedName: string;
  photoCount: number;
  createdAt: string;
  updatedAt: string;
}
export interface RequestDetailResponse {
  request: {
    id: number;
    title: string;
    description: string;
    status: RequestStatus;
    priority: Priority;
    unitId: number;
    unitLabel: string;
    propertyName: string;
    raisedByName: string;
    assignedTo: string | null;
    createdAt: string;
    updatedAt: string;
    photos: string[];
  };
  comments: {
    id: number;
    authorName: string;
    mine: boolean;
    body: string;
    createdAt: string;
    photo: string | null;
  }[];
  assignees: { id: string; name: string; role: string }[];
  canComment: boolean;
}

export interface BillGuess {
  ai: boolean;
  amount: number | null;
  date: string | null;
  vendor: string;
  category: string | null;
  note: string;
  confidence: number;
}

export interface ExpenseRow {
  id: number;
  propertyId: number;
  propertyName: string;
  category: string;
  amount: number;
  date: string;
  note: string;
  approved: boolean;
  submittedByName: string;
}
export interface ExpensesResponse {
  rows: ExpenseRow[];
  properties: { id: number; name: string }[];
}

export interface InviteRow {
  id: number;
  role: "staff" | "tenant";
  name: string;
  token: string;
  expiresAt: string;
  createdAt: string;
  unitLabel: string;
  propertyName: string;
  state: "valid" | "claimed" | "expired" | "locked";
}
export interface InvitesResponse {
  invites: InviteRow[];
  people: {
    id: string;
    role: string;
    fullName: string;
    email: string;
    lastActiveAt: string | null;
    devices: number;
  }[];
}
export interface CreatedInvite {
  id: number;
  token: string;
  pin: string;
  role: "staff" | "tenant";
  name: string;
  expiresAt: string;
  unitLabel?: string;
  propertyName?: string;
}
export interface InviteInfo {
  role: "staff" | "tenant";
  name: string;
  ownerName: string;
  unitLabel: string;
  propertyName: string;
  state: "valid" | "claimed" | "expired" | "locked";
}

export interface ReceiptItem {
  id: number;
  number: string;
  paymentId: number;
  amount: number;
  method: string;
  paidOn: string;
  month: string;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
  createdAt: string;
  voided?: boolean;
  monthTo?: string | null;
  months?: number;
}
export interface AgreementItem {
  tenancyId: number;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
  propertyName: string;
  rent: number;
  startDate: string;
  endDate: string | null;
  document: { id: number; number: string; createdAt: string } | null;
}
export interface TenantDocuments {
  receipts: ReceiptItem[];
  agreements: {
    id: number;
    number: string;
    tenancyId: number;
    createdAt: string;
  }[];
}

export type MeterKind = "electricity" | "water";
export interface MeterReading {
  id: number;
  unitId: number;
  unitLabel: string;
  kind: MeterKind;
  reading: number;
  previous: number | null;
  usage: number | null;
  rate: number;
  amount: number;
  confidence: number | null;
  readOn: string;
  applied: boolean;
  recordedByName: string;
  photo: string | null;
  status: "pending" | "approved";
  flag: string;
}
interface MeterUnit {
  id: number;
  label: string;
  propertyId: number;
  propertyName: string;
  tenantName: string;
  occupied: boolean;
  last: { electricity: MeterReading | null; water: MeterReading | null };
}
export interface MeterRates {
  electricity: number;
  water: number;
}
export interface MeterProperty extends MeterRates {
  id: number;
  name: string;
  custom: { electricity: boolean; water: boolean };
}
export interface MetersResponse {
  rates: MeterRates;
  properties: MeterProperty[];
  autoBill: boolean;
  pendingCount: number;
  units: MeterUnit[];
  readings: MeterReading[];
}
export interface MeterGuess {
  reading: number | null;
  confidence: number;
  note: string;
}

export interface ReportMonth {
  month: string;
  income: number;
  expenses: number;
  profit: number;
  billed: number;
  collectedOnBill: number;
  occupied: number;
  units: number;
}
export interface ReportResponse {
  span: number;
  from: string;
  to: string;
  today: string;
  properties: { id: number; name: string }[];
  totals: {
    income: number;
    expenses: number;
    profit: number;
    billed: number;
    collected: number;
    collectionRate: number;
    occupancy: number;
    units: number;
  };
  months: ReportMonth[];
  byProperty: {
    id: number;
    name: string;
    income: number;
    expenses: number;
    profit: number;
    units: number;
    occupied: number;
  }[];
  categories: { category: string; amount: number }[];
  latePayers: {
    tenantId: number;
    tenantName: string;
    lateMonths: number;
    months: number;
    unpaid: number;
    avgDaysLate: number;
  }[];
  vacancy: {
    unitId: number;
    unitLabel: string;
    propertyName: string;
    vacantMonths: number;
  }[];
  fy: number | null;
  label: string;
  years: { fy: number; label: string }[];
  complete: boolean;
  byTenant: {
    tenantId: number;
    tenantName: string;
    units: string;
    received: number;
    billed: number;
  }[];
  tax: {
    rentReceived: number;
    municipalTax: number;
    netAnnualValue: number;
    standardDeduction: number;
    taxable: number;
  };
  tds: {
    fy: number;
    label: string;
    rate: number;
    landlordHasPan: boolean;
    total: number;
    tenants: {
      tenancyId: number;
      tenantId: number;
      tenantName: string;
      unitLabel: string;
      monthlyRent: number;
      rentForYear: number;
      tds: number;
      deductIn: string;
      form26qcBy: string;
    }[];
  };
}

export type FlowKey = "meter_to_bill" | "rent_reminders" | "auto_receipts" | "advance_rent" | "lease_alerts" | "prorate" | "late_fees" | "recurring_expenses";
export interface Flow {
  key: FlowKey;
  title: string;
  sub: string;
  enabled: boolean;
  config: Record<string, number>;
}
export interface AutomationsResponse {
  flows: Flow[];
  queued: number;
  runs: {
    id: number;
    action: string;
    entity: string;
    entityId: string | null;
    createdAt: string;
  }[];
}
export interface ReminderItem {
  id: number;
  month: string;
  balance: number;
  dueDate: string;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
  overdue: boolean;
  reason: string;
}
export interface RemindersResponse {
  enabled: boolean;
  items: ReminderItem[];
}

export type LeaseState = "active" | "ending" | "holdover" | "moving_out" | "ended";

export interface LeaseTerm {
  id: number;
  startDate: string;
  endDate: string | null;
  rent: number;
  dueDay: number;
  deposit: number;
  reason: "initial" | "renewal" | "revision";
  note: string;
  createdAt: string;
}

export interface SettlementDeduction {
  id: number;
  kind: "damage" | "rent" | "utility" | "other";
  description: string;
  amount: number;
}
export interface SettlementInfo {
  id: number;
  status: "draft" | "final";
  number: string;
  moveOutDate: string;
  depositHeld: number;
  outstandingRent: number;
  pendingUtilities: number;
  advanceUnused: number;
  deductionTotal: number;
  refundAmount: number;
  refundStatus: "pending" | "paid";
  refundMethod: string;
  refundRef: string;
  refundPaidOn: string | null;
  note: string;
  finalizedAt: string | null;
  deductions: SettlementDeduction[];
}

export interface LeaseResponse {
  tenancy: {
    id: number;
    tenantId: number;
    tenantName: string;
    unitLabel: string;
    propertyName: string;
    rent: number;
    dueDay: number;
    deposit: number;
    startDate: string;
    endDate: string | null;
    moveOutDate: string | null;
    status: string;
    state: LeaseState;
  };
  terms: LeaseTerm[];
  renewal: { effectiveFrom: string; endDate: string } | null;
  settlement: SettlementInfo | null;
}

export interface SettlementResponse {
  tenancy: {
    id: number;
    tenantId: number;
    tenantName: string;
    unitLabel: string;
    propertyName: string;
    deposit: number;
    startDate: string;
    endDate: string | null;
    moveOutDate: string | null;
    status: string;
  };
  suggestedMoveOut: string;
  settlement: SettlementInfo | null;
  preview: {
    depositHeld: number;
    outstandingRent: number;
    pendingUtilities: number;
    advanceUnused: number;
  } | null;
}

interface ChargeFee {
  id: number;
  period: string;
  amount: number;
  note: string;
  createdAt: string;
  waivedAt: string | null;
  waiveReason: string;
}
export interface ChargeFeesResponse {
  fees: ChargeFee[];
}

export type Frequency = "monthly" | "quarterly" | "half_yearly" | "yearly";
export interface RecurringExpense {
  id: number;
  propertyId: number;
  propertyName: string;
  category: string;
  amount: number;
  frequency: Frequency;
  nextDate: string;
  note: string;
  active: boolean;
  generated: number;
  lastDate: string | null;
}
export interface RecurringResponse {
  enabled: boolean;
  items: RecurringExpense[];
  properties: { id: number; name: string }[];
}

export interface NotificationItem {
  id: number;
  kind: string;
  title: string;
  body: string;
  url: string;
  read: boolean;
  createdAt: string;
}
export interface NotificationsResponse {
  items: NotificationItem[];
  unread: number;
  more: boolean;
}

export interface PanResponse {
  pan: string;
  role: "owner" | "tenant";
}

export interface StatementTenancy {
  tenancyId: number;
  tenantId: number;
  tenantName: string;
  unitLabel: string;
  propertyName: string;
  startDate: string;
  status: string;
  firstMonth: string | null;
  lastMonth: string | null;
}
export interface StatementsResponse {
  tenancies: StatementTenancy[];
  fys: number[];
  today: string;
}

interface QrUnit {
  unitId: number;
  label: string;
  propertyName: string;
  tenantName: string;
  code: string;
  payCode: string;
}
export interface QrResponse {
  units: QrUnit[];
  payee?: { name: string; upiId: string };
}

export interface ScanResponse {
  unit: {
    id: number;
    label: string;
    type: string;
    propertyName: string;
    address: string;
  };
  tenancy: {
    id: number;
    tenantId: number;
    tenantName: string;
    endDate: string | null;
  } | null;
  role: "owner" | "staff" | "tenant";
  mine: boolean;
  openRequests: {
    id: number;
    title: string;
    status: string;
    priority: string;
  }[];
  lastReadings: {
    kind: string;
    reading: number | null;
    readOn: string | null;
  }[];
}

export interface VerifyResponse {
  valid: boolean;
  number?: string;
  amount?: number;
  paidOn?: string;
  month?: string;
  monthTo?: string | null;
  voided?: boolean;
  voidedOn?: string | null;
  issuedOn?: string;
  method?: string;
  months?: number;
  tenant?: string;
  unit?: string;
  property?: string;
  landlord?: string;
  checkedAt?: string;
}

export interface BackupStatus {
  lastBackupAt: string | null;
  canRestore: boolean;
}

const BACKUP_REMINDER_DAYS = 30;

export function backupIsStale(s: BackupStatus | undefined, now = Date.now()): boolean {
  if (!s || s.canRestore) return false;
  return !s.lastBackupAt || now - Date.parse(s.lastBackupAt) > BACKUP_REMINDER_DAYS * 86400000;
}

export interface UnitReceipt {
  id: number;
  unitId: number;
  tenancyId: number | null;
  purpose: "deposit" | "maintenance" | "other";
  amount: number;
  method: "upi" | "cash" | "bank" | "cheque";
  utr: string;
  ref: string;
  paidOn: string;
  note: string;
  status: "confirmed" | "void";
  voidReason: string;
  voidedAt: string | null;
  createdAt: string;
}

export interface UnitReceiptsResponse {
  receipts: UnitReceipt[];
  deposit: { tenancyId: number; agreed: number; received: number; left: number } | null;
  refs: { deposit: string; maintenance: string; other: string };
}

export type StatementTarget =
  | { type: "charge"; chargeId: number; tenancyId: number; month: string; due: number; tenantName: string; unitLabel: string; propertyName: string }
  | { type: "tenancy"; tenancyId: number; due: number; months: number; tenantName: string; unitLabel: string; propertyName: string }
  | { type: "unit"; unitId: number; purpose: UnitReceipt["purpose"]; unitLabel: string; propertyName: string; tenantName: string };

export interface StatementMatchLine {
  row: number;
  date: string | null;
  amount: number;
  text: string;
  utr: string;
  method: "upi" | "bank";
  ref: string;
  purpose: string;
  target: StatementTarget | null;
  recordedOn: string | null;
  unknownRef: boolean;
}

export interface DeletionState {
  role: "owner" | "staff" | "tenant";
  request: { id: number; status: "pending" | "declined" | "approved"; reason: string; createdAt: string; decidedAt: string | null } | null;
  scheduled: { requestedAt: string; dueAt: string } | null;
  graceDays: number;
}

export interface DeletionRequestItem {
  id: number;
  role: "staff" | "tenant";
  status: "pending" | "approved" | "declined";
  reason: string;
  createdAt: string;
  decidedAt: string | null;
  name: string;
  email: string;
}
