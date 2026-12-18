import { eq } from "drizzle-orm";
import { db, documents, invites, properties, units } from "./db/index.ts";
import { env } from "./core/util.ts";
import { MONTHS_EN, firstName, rupees } from "../shared/format.ts";
import { readCode } from "./core/http.ts";
import { ownerProfile } from "./domain/data.ts";
import { receiptData } from "./domain/documents.ts";
import { publicPayDetails, publicUnitPayDetails } from "./routes/payLinks.ts";
import { PIN_LIMIT } from "./routes/invites.ts";

interface Preview {
  title: string;
  description: string;
  image: string;
  imageAlt: string;
}

export const PAGE_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(self), geolocation=(), microphone=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self' https://*.supabase.co wss://*.supabase.co; manifest-src 'self'; worker-src 'self' blob:",
};

export const SHARE_IMAGES = {
  app: "/img/og.jpg",
  invite: "/img/og-invite.jpg",
  receipt: "/img/og-receipt.jpg",
} as const;

export const APP_PREVIEW: Preview = {
  title: "pOS · Rent, tenants and UPI payments",
  description: "Track rent, confirm UPI payments, handle repairs and share receipts. For landlords, staff and tenants in India.",
  image: SHARE_IMAGES.app,
  imageAlt: "pOS app icon beside an apartment building and a phone showing rent paid",
};

const UNIT_PREVIEW: Preview = {
  title: "Unit QR code · pOS",
  description:
    "Opens this unit in pOS. The owner, their staff and the tenant who lives here see its details and can report a problem; anyone else sees nothing.",
  image: SHARE_IMAGES.app,
  imageAlt: APP_PREVIEW.imageAlt,
};

export function isPreviewPath(pathname: string): boolean {
  return pathname === "/" || /^\/(join|verify|u|pay)\/[^/]+\/?$/.test(pathname) || /^\/pay\/u\/[^/]+\/?$/.test(pathname);
}

const monthName = (m: string) => `${MONTHS_EN[Number(m.slice(5, 7)) - 1] ?? ""} ${m.slice(0, 4)}`.trim();
const shortDate = (d: Date | string) =>
  new Date(d).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
const METHODS: Record<string, string> = {
  upi: "UPI",
  cash: "cash",
  bank: "bank transfer",
};

async function invitePreview(token: string): Promise<Preview> {
  const generic: Preview = {
    title: "You're invited to pOS",
    description: "Open the link and enter the 6-digit PIN your landlord gives you to join their workspace on pOS.",
    image: SHARE_IMAGES.invite,
    imageAlt: "A pOS invite card with a QR code and a PIN",
  };
  if (!/^[\w-]{8,128}$/.test(token)) return generic;
  const [inv] = await db.select().from(invites).where(eq(invites.token, token)).limit(1);
  if (!inv)
    return {
      ...generic,
      title: "This pOS invite link isn't valid",
      description: "Ask for a new invite link.",
    };
  const owner = await ownerProfile(inv.ownerId);
  const ownerName = (owner?.fullName ?? "").trim();
  let unitLabel = "";
  let propertyName = "";
  if (inv.unitId) {
    const [u] = await db.select().from(units).where(eq(units.id, inv.unitId));
    if (u) {
      unitLabel = u.label;
      const [p] = await db.select().from(properties).where(eq(properties.id, u.propertyId));
      propertyName = p?.name ?? "";
    }
  }
  const askOwner = `Ask ${firstName(ownerName) || "the owner"} to send a new invite link.`;
  if (inv.claimedBy || inv.claimedAt)
    return {
      ...generic,
      title: "This pOS invite has already been used",
      description: `If that was you, just sign in. If not, ${askOwner.charAt(0).toLowerCase()}${askOwner.slice(1)}`,
    };
  if (inv.expiresAt < new Date())
    return {
      ...generic,
      title: "This pOS invite has expired",
      description: askOwner,
    };
  if (inv.attempts >= PIN_LIMIT)
    return {
      ...generic,
      title: "This pOS invite is locked",
      description: `Too many wrong PINs. ${askOwner}`,
    };

  const who = ownerName || "Your landlord";
  const place = [unitLabel, propertyName].filter(Boolean).join(", ");
  const what =
    inv.role === "staff"
      ? `Staff invite${propertyName ? ` for ${propertyName}` : ""}. Handle maintenance requests and log expenses.`
      : `Tenant invite${place ? ` for ${place}` : ""}. See your rent, pay by UPI and raise repair requests.`;
  return {
    ...generic,
    title: `${who} invited you to pOS`,
    description: `${what} Ask ${firstName(ownerName) || "them"} for your 6-digit PIN · link expires ${shortDate(inv.expiresAt)}.`,
  };
}

async function receiptPreview(code: string): Promise<Preview> {
  const generic: Preview = {
    title: "Check a pOS rent receipt",
    description: "Open the link to check a rent receipt against the landlord's ledger.",
    image: SHARE_IMAGES.receipt,
    imageAlt: "A rent receipt with a green verified stamp and a QR code",
  };
  const id = await readCode("receipt", code);
  if (!id) return generic;
  const [d] = await db.select().from(documents).where(eq(documents.id, id));
  if (!d || d.kind !== "receipt" || !d.ownerId || !d.paymentId) return generic;
  const r = await receiptData(d.ownerId, d.paymentId);
  if (!r) return generic;
  const span = r.monthTo && r.monthTo !== r.month ? `${monthName(r.month)} – ${monthName(r.monthTo)}` : monthName(r.month);
  const place = [r.unitLabel, r.propertyName].filter(Boolean).join(", ");
  const parts = [
    `Receipt ${r.number} for ${span}`,
    place,
    `Paid ${shortDate(r.paidOn)}${METHODS[r.method] ? ` by ${METHODS[r.method]}` : ""}`,
    r.ownerName ? `Landlord ${r.ownerName.trim().slice(0, 80)}` : "",
  ].filter(Boolean);
  return {
    ...generic,
    title: r.voided ? `Voided rent receipt · ${rupees(r.amount)}` : `Genuine rent receipt · ${rupees(r.amount)}`,
    description: r.voided
      ? `${parts.join(" · ")}. This receipt was voided${r.voidedOn ? ` on ${shortDate(r.voidedOn)}` : ""}.`
      : `${parts.join(" · ")}. Tap to check it against the landlord's ledger.`,
  };
}

const PAY_PREVIEW: Preview = {
  title: "Pay rent by UPI · pOS",
  description: "Opens GPay, PhonePe, Paytm, BHIM or any UPI app with the amount filled in. The money goes straight to the owner's UPI ID.",
  image: SHARE_IMAGES.app,
  imageAlt: APP_PREVIEW.imageAlt,
};

async function payPreview(code: string): Promise<Preview> {
  const id = await readCode("pay", code);
  const d = id ? await publicPayDetails(id) : null;
  if (!d) return { ...PAY_PREVIEW, title: "This pOS pay link isn't valid", description: "Ask the owner to send a new one." };
  const who = d.payee.name || "the owner";
  const place = [d.unitLabel, d.propertyName].filter(Boolean).join(", ");
  const what = `Rent for ${monthName(d.month)}${place ? ` · ${place}` : ""}`;
  if (d.status === "paid") return { ...PAY_PREVIEW, title: `Rent for ${monthName(d.month)} is paid`, description: `${what}. Nothing is due on this link.` };
  if (d.amount === 0)
    return { ...PAY_PREVIEW, title: `Payment to ${who} is awaiting confirmation`, description: `${what}. ${rupees(d.pending)} was reported as paid.` };
  return {
    ...PAY_PREVIEW,
    title: `Pay ${rupees(d.amount)} rent to ${who}`,
    description: `${what} · due ${shortDate(d.dueDate)}. ${PAY_PREVIEW.description}`,
  };
}

const UNIT_PAY_PREVIEW: Preview = {
  title: "Pay rent by UPI · pOS",
  description: "Shows what's due for this unit today and opens any UPI app with the amount filled in. Deposits and maintenance can be paid here too.",
  image: SHARE_IMAGES.app,
  imageAlt: APP_PREVIEW.imageAlt,
};

async function unitPayPreview(code: string): Promise<Preview> {
  const id = await readCode("payunit", code);
  const d = id ? await publicUnitPayDetails(id) : null;
  if (!d)
    return {
      ...UNIT_PAY_PREVIEW,
      title: "This pOS pay QR code isn't valid",
      description: "It may be damaged or no longer in use. Ask the owner for a new one.",
    };
  const who = d.payee.name || "the owner";
  const place = [d.unitLabel, d.propertyName].filter(Boolean).join(", ");
  if (!d.occupied)
    return { ...UNIT_PAY_PREVIEW, title: `Pay ${who}${place ? ` · ${place}` : ""}`, description: "Pay a deposit, maintenance or another amount by UPI." };
  if (d.due > 0) {
    const oldest = d.months[0];
    const what =
      d.months.length > 1
        ? `${d.months.length} months open, oldest due ${shortDate(oldest.dueDate)}`
        : `Rent for ${monthName(oldest.month)} · due ${shortDate(oldest.dueDate)}`;
    return {
      ...UNIT_PAY_PREVIEW,
      title: `Pay ${rupees(d.due)} rent to ${who}`,
      description: `${place ? `${place} · ` : ""}${what}. Pay in full, half or any amount by UPI.`,
    };
  }
  const status = d.paidThrough ? `Rent is paid through ${monthName(d.paidThrough)}` : "Nothing is due right now";
  return {
    ...UNIT_PAY_PREVIEW,
    title: place ? `Pay rent · ${place}` : UNIT_PAY_PREVIEW.title,
    description:
      d.pending > 0 ? `${status}. ${rupees(d.pending)} is waiting for ${who} to confirm.` : `${status}. Deposits and maintenance can be paid here too.`,
  };
}

export async function previewFor(pathname: string): Promise<Preview> {
  const unitPay = /^\/pay\/u\/([^/]+)\/?$/.exec(pathname);
  if (unitPay) {
    try {
      return await unitPayPreview(decodeURIComponent(unitPay[1]));
    } catch (e) {
      if (!(e instanceof URIError)) console.error("link preview lookup failed", e);
      return e instanceof URIError ? APP_PREVIEW : UNIT_PAY_PREVIEW;
    }
  }
  const m = /^\/(join|verify|u|pay)\/([^/]+)\/?$/.exec(pathname);
  if (!m) return APP_PREVIEW;
  let key = "";
  try {
    key = decodeURIComponent(m[2]);
  } catch {
    return APP_PREVIEW;
  }
  try {
    if (m[1] === "join") return await invitePreview(key);
    if (m[1] === "verify") return await receiptPreview(key);
    if (m[1] === "pay") return await payPreview(key);
    return UNIT_PREVIEW;
  } catch (e) {
    console.error("link preview lookup failed", e);
    return m[1] === "join"
      ? {
          ...APP_PREVIEW,
          title: "You're invited to pOS",
          image: SHARE_IMAGES.invite,
        }
      : m[1] === "verify"
        ? {
            ...APP_PREVIEW,
            title: "Check a pOS rent receipt",
            image: SHARE_IMAGES.receipt,
          }
        : m[1] === "pay"
          ? PAY_PREVIEW
          : UNIT_PREVIEW;
  }
}

const escapeAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function applyPreview(html: string, p: Preview, origin: string, pageUrl: string): string {
  const title = clip(p.title, 90);
  const description = clip(p.description, 240);
  const image = new URL(p.image, origin).toString();
  const tags = [
    `<title>${escapeAttr(title)}</title>`,
    `<meta name="description" content="${escapeAttr(description)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="pOS" />`,
    `<meta property="og:locale" content="en_IN" />`,
    `<meta property="og:url" content="${escapeAttr(pageUrl)}" />`,
    `<meta property="og:title" content="${escapeAttr(title)}" />`,
    `<meta property="og:description" content="${escapeAttr(description)}" />`,
    `<meta property="og:image" content="${escapeAttr(image)}" />`,
    ...(image.startsWith("https:") ? [`<meta property="og:image:secure_url" content="${escapeAttr(image)}" />`] : []),
    `<meta property="og:image:type" content="image/jpeg" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${escapeAttr(p.imageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeAttr(title)}" />`,
    `<meta name="twitter:description" content="${escapeAttr(description)}" />`,
    `<meta name="twitter:image" content="${escapeAttr(image)}" />`,
  ].join("\n    ");
  const stripped = html.replace(/<title>[^<]*<\/title>\s*/i, "").replace(/<meta\s+(?:property|name)="(?:og:[^"]*|twitter:[^"]*|description)"[^>]*>\s*/gi, "");
  return stripped.replace(/<head>/i, `<head>\n    ${tags}`);
}

function publicOrigin(requestUrl: URL): string {
  const configured = env("APP_URL");
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {}
  }
  return requestUrl.origin;
}

export async function servePreview(request: Request, shellHtml: string | null): Promise<Response> {
  if (!shellHtml) return new Response("Not found", { status: 404 });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });

  const url = new URL(request.url);
  let html = shellHtml;
  try {
    const origin = publicOrigin(url);
    const preview = await previewFor(url.pathname);
    html = applyPreview(html, preview, origin, new URL(url.pathname, origin).toString());
  } catch (e) {
    console.error("link preview failed; serving the plain app shell", e);
  }

  const headers = new Headers();
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-cache");
  for (const [k, v] of Object.entries(PAGE_HEADERS)) headers.set(k, v);
  return new Response(request.method === "HEAD" ? null : html, {
    status: 200,
    headers,
  });
}
