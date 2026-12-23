export type PayFeedback = "money" | "notify";

export function payFeedback(status: string | null | undefined): PayFeedback {
  return status === "confirmed" ? "money" : "notify";
}

export function isConfirmed(status: string | null | undefined): boolean {
  return status === "confirmed";
}
