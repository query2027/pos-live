export type PayRefKind = "R" | "T" | "D" | "M" | "X";
export interface PayRef {
  kind: PayRefKind;
  id: number;
  code: string;
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const KINDS: readonly PayRefKind[] = ["R", "T", "D", "M", "X"];
const MAX_ID = 2_147_483_647;
const OFFSET = 1024;

export const PURPOSE_LABEL: Record<PayRefKind, string> = {
  R: "Rent",
  T: "Rent",
  D: "Deposit",
  M: "Maintenance",
  X: "Payment",
};

function check(kind: PayRefKind, body: string): string {
  let sum = (KINDS.indexOf(kind) + 1) * 7;
  for (let i = 0; i < body.length; i++) sum += (i + 2) * (ALPHABET.indexOf(body[i]) + 1);
  return ALPHABET[sum % 32];
}

export function payRef(kind: PayRefKind, id: number): string {
  if (!Number.isSafeInteger(id) || id <= 0 || id > MAX_ID) return "";
  let n = id + OFFSET;
  let body = "";
  while (n > 0) {
    body = ALPHABET[n % 32] + body;
    n = Math.floor(n / 32);
  }
  return `${kind}${body}${check(kind, body)}`;
}

const normalize = (s: string) =>
  s
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/[^0-9A-Z]/g, "");

export function parsePayRef(token: string): PayRef | null {
  const raw = (token ?? "").trim().toUpperCase();
  const kind = raw[0] as PayRefKind;
  if (!KINDS.includes(kind)) return null;
  const rest = normalize(raw.slice(1));
  if (rest.length < 4 || rest.length > 8) return null;
  const body = rest.slice(0, -1);
  if (rest.at(-1) !== check(kind, body) || body[0] === "0") return null;
  let id = 0;
  for (const ch of body) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    id = id * 32 + v;
  }
  id -= OFFSET;
  if (!Number.isSafeInteger(id) || id <= 0 || id > MAX_ID) return null;
  return { kind, id, code: `${kind}${body}${rest.at(-1)}` };
}

export function findPayRef(...texts: (string | null | undefined)[]): PayRef | null {
  const text = texts.filter(Boolean).join(" ");
  if (!text) return null;
  for (const m of text.matchAll(/\bref(?:erence)?\.?\s*(?:no\.?|#)?\s*[:\-#]?\s*([A-Za-z][A-Za-z0-9-]{2,10})/gi)) {
    const r = parsePayRef(m[1].replace(/-/g, ""));
    if (r) return r;
  }
  for (const m of text.matchAll(/\b([RTDMX][0-9A-Za-z]{4,8})\b/gi)) {
    if (!/\d/.test(m[1])) continue;
    const r = parsePayRef(m[1]);
    if (r) return r;
  }
  for (const m of text.matchAll(/ref[:\-#]?([RTDMX][0-9A-Za-z]{4,8})/gi)) {
    for (let n = m[1].length; n >= 5; n--) {
      const part = m[1].slice(0, n);
      if (!/\d/.test(part)) continue;
      const r = parsePayRef(part);
      if (r) return r;
    }
  }
  return null;
}

export function noteWithRef(note: string, ref: string, max = 50): string {
  const base = (note ?? "").replace(/\s+/g, " ").trim();
  if (!ref) return base.slice(0, max);
  const tail = ` Ref ${ref}`;
  const room = Math.max(0, max - tail.length);
  return `${base.slice(0, room).trim()}${tail}`.trim();
}
