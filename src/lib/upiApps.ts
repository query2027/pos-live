type UpiPlatform = "android" | "ios" | "desktop";
type UpiAppId = "gpay" | "phonepe" | "paytm" | "bhim";

export interface UpiApp {
  id: UpiAppId;
  name: string;
  mark: string;
  color: string;
  android: string;
  ios?: string;
}

export const UPI_APPS: UpiApp[] = [
  { id: "gpay", name: "Google Pay", mark: "G", color: "#1a73e8", android: "com.google.android.apps.nbu.paisa.user", ios: "gpay://upi/pay" },
  { id: "phonepe", name: "PhonePe", mark: "Pe", color: "#5f259f", android: "com.phonepe.app", ios: "phonepe://pay" },
  { id: "paytm", name: "Paytm", mark: "P", color: "#00a6e6", android: "net.one97.paytm", ios: "paytmmp://pay" },
  { id: "bhim", name: "BHIM", mark: "B", color: "#e8711c", android: "in.org.npci.upiapp" },
];

export function upiPlatform(ua: string, touchPoints = 0): UpiPlatform {
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return "ios";
  return "desktop";
}

export const appsFor = (platform: UpiPlatform) => (platform === "android" ? UPI_APPS : platform === "ios" ? UPI_APPS.filter((a) => a.ios) : []);

export function appPayLink(link: string, app: UpiApp, platform: UpiPlatform): string {
  const query = link.slice(link.indexOf("?") + 1);
  if (!link.startsWith("upi://pay?")) return link;
  if (platform === "android") return `intent://pay?${query}#Intent;scheme=upi;package=${app.android};end`;
  if (platform === "ios" && app.ios) return `${app.ios}?${query}`;
  return link;
}

const KEY = "pos.upiApp.v1";

export function lastUpiApp(platform: UpiPlatform): UpiApp | null {
  try {
    const id = localStorage.getItem(KEY);
    return appsFor(platform).find((a) => a.id === id) ?? null;
  } catch {
    return null;
  }
}

export function rememberUpiApp(id: UpiAppId | null) {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {}
}
