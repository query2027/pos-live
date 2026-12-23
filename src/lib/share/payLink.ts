import { api } from "../api";

const urls = new Map<number, Promise<string>>();

export function payLinkUrl(chargeId: number): Promise<string> {
  let p = urls.get(chargeId);
  if (!p) {
    p = api<{ url: string }>(`/api/charges/${chargeId}/pay-link`).then((r) => r.url);
    p.catch(() => urls.delete(chargeId));
    urls.set(chargeId, p);
  }
  return p;
}

export async function sharePayLink(chargeId: number, text: string): Promise<"shared" | "copied" | "cancelled"> {
  const url = await payLinkUrl(chargeId);
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ text, url });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  await navigator.clipboard.writeText(`${text}\n${url}`);
  return "copied";
}
