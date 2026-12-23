export const CLIENT_ERROR_KINDS = ["boundary", "error", "rejection"] as const;
export type ClientErrorKind = (typeof CLIENT_ERROR_KINDS)[number];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const UPI = /\b[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}\b/g;
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const URL_QUERY = /(\bhttps?:\/\/[^\s?#"'<>]*|(?<![\w])\/[^\s?#"'<>]*)[?#][^\s"'<>)]*/g;
const KEY_VALUE = /\b(token|access_token|refresh_token|code|pin|password|secret|key|apikey|sig|signature|otp|token_hash|reset)=([^\s&"']+)/gi;
const PHONE = /(?:\+?\d[\d -]{7,}\d)/g;
const OPAQUE = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b/g;

export function scrubText(input: unknown, max = 2000): string {
  if (typeof input !== "string") return "";
  let s = input.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  s = s
    .replace(URL_QUERY, (_, base: string) => `${base}?[redacted]`)
    .replace(KEY_VALUE, (_, k: string) => `${k}=[redacted]`)
    .replace(BEARER, "$1 [redacted]")
    .replace(JWT, "[token]")
    .replace(EMAIL, "[email]")
    .replace(UPI, "[upi]")
    .replace(OPAQUE, "[token]")
    .replace(PHONE, "[number]");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function scrubPath(input: unknown): string {
  if (typeof input !== "string") return "";
  const path = input.split(/[?#]/)[0].slice(0, 300);
  return path
    .split("/")
    .map((seg) => (/\d/.test(seg) && seg.length >= 6 ? ":id" : seg.length > 40 ? ":id" : seg))
    .join("/");
}

export function coarseDevice(ua: unknown): string {
  if (typeof ua !== "string" || !ua) return "";
  const os = /Android/i.test(ua)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "iOS"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac OS X|Macintosh/i.test(ua)
          ? "macOS"
          : /CrOS/i.test(ua)
            ? "ChromeOS"
            : /Linux/i.test(ua)
              ? "Linux"
              : "Other";
  const browser = /SamsungBrowser/i.test(ua)
    ? "Samsung Internet"
    : /Edg\//i.test(ua)
      ? "Edge"
      : /Firefox|FxiOS/i.test(ua)
        ? "Firefox"
        : /Chrome|CriOS/i.test(ua)
          ? "Chrome"
          : /Safari/i.test(ua)
            ? "Safari"
            : "Other";
  return `${os} · ${browser}`;
}

export function cleanRelease(v: unknown): string {
  return typeof v === "string" && /^[0-9A-Za-z.+-]{1,20}$/.test(v) ? v : "";
}
