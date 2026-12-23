import type { buildReport } from "../../server/domain/reports.ts";

export interface ReceiptLine {
  month: string;
  rent: number;
  extra: number;
  chargeAmount: number;
  applied: number;
  balance: number;
}

export interface ReceiptModel {
  kind: "receipt";
  documentId: number;
  filename: string;
  number: string;
  issuedOn: string;
  voided: boolean;
  voidedOn: string | null;
  voidReason: string;
  amount: number;
  amountWords: string;
  tenantName: string;
  tenantPhone?: string;
  month: string;
  monthTo?: string;
  lines?: ReceiptLine[];
  unitLabel: string;
  propertyName: string;
  address: string;
  paidOn: string;
  method: string;
  utr: string;
  note: string;
  chargeAmount: number;
  extra: number;
  paidTotal: number;
  balance: number;
  ownerName: string;
  ownerPhone: string;
  ownerUpi: string;
  verifyUrl?: string;
}

export interface AgreementModel {
  kind: "agreement";
  filename: string;
  number: string;
  today: string;
  place: string;
  landlord: string;
  ownerPhone: string;
  ownerUpi: string;
  tenantName: string;
  tenantPhone: string;
  tenantIdNote: string;
  unitLabel: string;
  unitType: string;
  propertyName: string;
  address: string;
  startDate: string;
  endDate: string;
  months: number;
  rent: number;
  rentWords: string;
  dueDay: number;
  deposit: number;
  depositWords: string;
  electricityRate: number;
  waterRate: number;
}

type ReportData = Awaited<ReturnType<typeof buildReport>>;

export interface ReportModel {
  kind: "report";
  filename: string;
  ownerName: string;
  scope: string;
  report: ReportData;
}

export interface SettlementModel {
  kind: "settlement";
  filename: string;
  number: string;
  final: boolean;
  issuedOn: string;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
  propertyName: string;
  address: string;
  startDate: string;
  moveOutDate: string;
  depositHeld: number;
  outstandingRent: number;
  pendingUtilities: number;
  advanceUnused: number;
  deductions: { kind: string; description: string; amount: number }[];
  deductionTotal: number;
  refundAmount: number;
  refundStatus: string;
  refundMethod: string;
  refundRef: string;
  refundPaidOn: string | null;
  note: string;
  ownerName: string;
  ownerPhone: string;
  ownerPan: string;
}

export interface StatementModel {
  kind: "statement";
  filename: string;
  period: "month" | "year" | "fy";
  periodLabel: string;
  from: string;
  to: string;
  issuedOn: string;
  tenantName: string;
  tenantPhone: string;
  tenantPan: string;
  unitLabel: string;
  propertyName: string;
  address: string;
  ownerName: string;
  ownerPhone: string;
  ownerPan: string;
  months: {
    month: string;
    rent: number;
    utilities: number;
    fees: number;
    charged: number;
    paid: number;
    balance: number;
  }[];
  payments: {
    paidOn: string;
    amount: number;
    method: string;
    utr: string;
    receipt: string;
    months: string;
  }[];
  totalRent: number;
  totalCharged: number;
  totalPaid: number;
  balance: number;
}

export type DocumentModel = ReceiptModel | AgreementModel | ReportModel | SettlementModel | StatementModel;
