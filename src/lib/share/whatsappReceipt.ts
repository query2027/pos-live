import { useCallback, useState } from "react";
import type { ReceiptModel } from "../../../shared/pdf/models";
import { api, ApiError, invalidate } from "../api";
import { firstName, monthLabel, rupees } from "../format";
import { whatsappLink } from "../links";
import { useToast } from "../../components/kit";

type WhatsAppResult = { kind: "shared" } | { kind: "cancelled" } | { kind: "chat"; image: "copied" | "downloaded" } | { kind: "retry" };

const ready = new Map<number, { file: File; text: string; phone: string; at: number }>();
const FRESH_MS = 3 * 60_000;

export function canShareImage(): boolean {
  try {
    const probe = new File([new Uint8Array([0])], "receipt.png", {
      type: "image/png",
    });
    return !!navigator.canShare?.({ files: [probe] }) && isTouchDevice();
  } catch {
    return false;
  }
}

const isTouchDevice = () => matchMedia("(pointer: coarse)").matches || /Android|iPhone|iPad/i.test(navigator.userAgent);

function receiptMessage(m: ReceiptModel): string {
  const first = firstName(m.tenantName || "") || "there";
  const span =
    m.monthTo && m.monthTo !== m.month ? `${monthLabel(m.month, true, "en")} – ${monthLabel(m.monthTo, true, "en")}` : monthLabel(m.month, true, "en");
  const lines = [
    m.voided
      ? `Hi ${first}, receipt ${m.number} (${rupees(m.amount)}) for ${span} has been voided.`
      : `Hi ${first}, here is your rent receipt ${m.number} for ${span}: ${rupees(m.amount)} received with thanks.`,
  ];
  if (m.verifyUrl) lines.push(`Check it any time: ${m.verifyUrl}`);
  if (m.ownerName) lines.push(`– ${m.ownerName}`);
  return lines.join("\n");
}

async function prepare(paymentId: number, phoneHint?: string) {
  const cached = ready.get(paymentId);
  if (cached && Date.now() - cached.at < FRESH_MS) return cached;
  const r = await api<{ number: string; created: boolean }>(`/api/payments/${paymentId}/receipt`, { method: "POST" });
  if (r.created) invalidate("/api/receipts");
  const model = await api<ReceiptModel>(`/api/payments/${paymentId}/receipt.json`);
  let file: File;
  try {
    const { renderReceiptImage } = await import("./receiptImage");
    file = await renderReceiptImage(model);
  } catch (e) {
    console.error("Receipt image drawing failed", e);
    throw new ApiError("Couldn't prepare the receipt image. Try again.", 0);
  }
  const out = {
    file,
    text: receiptMessage(model),
    phone: model.tenantPhone || phoneHint || "",
    at: Date.now(),
  };
  ready.set(paymentId, out);
  return out;
}

export function warmReceipt(paymentId: number, phoneHint?: string) {
  void prepare(paymentId, phoneHint).catch(() => {});
}

export function download(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function copyImage(file: File): Promise<boolean> {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") return false;
    await navigator.clipboard.write([new ClipboardItem({ [file.type]: file })]);
    return true;
  } catch {
    return false;
  }
}

async function whatsappReceipt(paymentId: number, phoneHint?: string): Promise<WhatsAppResult> {
  if (canShareImage()) {
    const { file, text } = await prepare(paymentId, phoneHint);
    try {
      await navigator.share({ files: [file], text });
      return { kind: "shared" };
    } catch (e) {
      const name = (e as Error).name;
      if (name === "AbortError") return { kind: "cancelled" };
      if (name === "NotAllowedError") return { kind: "retry" };
    }
  }

  const item = await prepare(paymentId, phoneHint);
  const copied = await copyImage(item.file);
  const tab = window.open(whatsappLink(item.phone, item.text), "_blank");
  if (!tab) return { kind: "retry" };
  tab.opener = null;
  if (!copied) download(item.file);
  return { kind: "chat", image: copied ? "copied" : "downloaded" };
}

function whatsappToast(r: WhatsAppResult): string | null {
  if (r.kind === "chat")
    return r.image === "copied" ? "Chat opened · receipt image copied, paste it with Ctrl+V" : "Chat opened · attach the downloaded receipt image";
  if (r.kind === "retry") return "Receipt image ready. Tap Send to open WhatsApp.";
  return null;
}

export function useWhatsAppReceipt() {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  const send = useCallback(
    async (paymentId: number, phone?: string) => {
      setBusy(paymentId);
      try {
        const res = await whatsappReceipt(paymentId, phone);
        const text = whatsappToast(res);
        if (res.kind === "retry")
          toast(text ?? "Receipt image ready", "whatsapp", {
            label: "Send",
            run: () =>
              void whatsappReceipt(paymentId, phone)
                .then((r) => {
                  const again = whatsappToast(r);
                  if (again && r.kind !== "retry") toast(again, "whatsapp");
                })
                .catch((e) => toast(e instanceof ApiError ? e.message : "Couldn't open WhatsApp.", "alert")),
          });
        else if (text) toast(text, "whatsapp");
      } catch (e) {
        toast(e instanceof ApiError ? e.message : "Couldn't prepare the receipt image.", "alert");
      } finally {
        setBusy(null);
      }
    },
    [toast],
  );
  return { busy, send };
}
