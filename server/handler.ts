import api from "./api.ts";
import { usePagesEnv } from "./core/util.ts";
import { isPreviewPath, servePreview } from "./preview.ts";
import { withRequestClient } from "./db/index.ts";

export interface PagesEnv {
  ASSETS: { fetch(input: Request | string | URL, init?: RequestInit): Promise<Response> };
  HYPERDRIVE?: { connectionString: string };
  [name: string]: unknown;
}
type WaitUntil = (work: Promise<unknown>) => void;
type Cf = { city?: string; region?: string; country?: string } | undefined;

const isApiPath = (pathname: string) => pathname === "/api" || pathname.startsWith("/api/");

const API_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox",
  "cross-origin-resource-policy": "same-origin",
  "x-robots-tag": "noindex, nofollow",
};

function secure(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(API_HEADERS)) out.headers.set(k, v);
  if (!out.headers.has("cache-control")) out.headers.set("cache-control", "no-store");
  return out;
}

function withGeo(request: Request): Request {
  const cf = (request as Request & { cf?: Cf }).cf;
  const headers = new Headers(request.headers);
  for (const k of ["x-pos-geo-city", "x-pos-geo-region", "x-pos-geo-country"]) headers.delete(k);
  if (cf?.city) headers.set("x-pos-geo-city", encodeURIComponent(cf.city));
  if (cf?.region) headers.set("x-pos-geo-region", encodeURIComponent(cf.region));
  if (cf?.country) headers.set("x-pos-geo-country", cf.country);
  return new Request(request, { headers });
}

async function shellHtml(env: PagesEnv, request: Request) {
  try {
    const res = await env.ASSETS.fetch(new URL("/", request.url));
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

export async function handle(request: Request, env: PagesEnv, waitUntil: WaitUntil): Promise<Response> {
  usePagesEnv(env);
  const { pathname } = new URL(request.url);
  const hyperdrive = env.HYPERDRIVE?.connectionString;
  if (isApiPath(pathname)) return withRequestClient(hyperdrive, async () => secure(await api.fetch(withGeo(request))), waitUntil);
  if (isPreviewPath(pathname)) {
    const shell = await shellHtml(env, request);
    return withRequestClient(hyperdrive, () => servePreview(request, shell), waitUntil);
  }
  return env.ASSETS.fetch(request);
}
