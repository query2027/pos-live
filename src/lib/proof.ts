import { scanUpload } from "./photo";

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

interface ProofScan {
  ai: boolean;
  read: ProofRead;
  matches: ProofMatch[];
  confident: boolean;
  warnings: string[];
}

export interface ScannedProof {
  key: string;
  preview: string;
  scan: ProofScan;
}

export async function scanProof(file: File, onStage?: (s: "upload" | "read") => void, onRead?: (partial: Partial<ProofRead>) => void): Promise<ScannedProof> {
  onStage?.("upload");
  const preview = URL.createObjectURL(file);
  const sending = scanUpload<ProofScan & { key: string }>(
    "/api/payments/scan",
    file,
    onRead
      ? (p) => {
          onStage?.("read");
          onRead(p as Partial<ProofRead>);
        }
      : undefined,
  );
  onStage?.("read");
  const { key, ...scan } = await sending;
  return { key, preview, scan };
}

export function proofDetails(r: ProofRead) {
  const { note: _note, ...rest } = r;
  return rest;
}

const SHARE_CACHE = "pos-share";
const SHARE_KEY = "/__shared/payment";

export async function takeSharedImage(): Promise<File | null> {
  try {
    if (!("caches" in self)) return null;
    const cache = await caches.open(SHARE_CACHE);
    const res = await cache.match(SHARE_KEY);
    if (!res) return null;
    await cache.delete(SHARE_KEY);
    const blob = await res.blob();
    const name = res.headers.get("x-file-name") || "shared.jpg";
    return new File([blob], name, { type: blob.type || "image/jpeg" });
  } catch {
    return null;
  }
}
