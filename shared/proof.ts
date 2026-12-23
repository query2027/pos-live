export interface ProofRead {
  amount: number | null;
  paidOn: string | null;
  payerName: string;
  payerUpi: string;
  payerPhone: string;
  payeeName: string;
  payeeUpi: string;
  utr: string;
  app: string;
  method: "upi" | "bank" | "cash" | null;
  status: "success" | "pending" | "failed" | "unknown";
  chatContact: string;
  remark: string;
  confidence: number;
  note: string;
}

export interface ProofMatch {
  tenancyId: number;
  tenantId: number;
  tenantName: string;
  tenantPhone: string;
  unitLabel: string;
  propertyName: string;
  chargeId: number | null;
  month: string | null;
  due: number;
  score: number;
  reasons: string[];
}
