import { readFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";

export interface HeaderRule {
  pattern: RegExp;
  headers: [name: string, value: string][];
}

const escapeRegExp = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&");

function patternToRegExp(pattern: string): RegExp {
  const body = escapeRegExp(pattern)
    .replace(/\*/g, ".*")
    .replace(/:[A-Za-z_]\w*/g, "[^/]+");
  return new RegExp(`^${body}$`);
}

function parseHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      current = { pattern: patternToRegExp(line.trim()), headers: [] };
      rules.push(current);
      continue;
    }
    const i = line.indexOf(":");
    if (!current || i < 1) continue;
    current.headers.push([line.slice(0, i).trim(), line.slice(i + 1).trim()]);
  }
  return rules;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".map": "application/json; charset=utf-8",
};

const HIDDEN = new Set(["_headers", "_redirects"]);

type Found = { path: string; size: number; mtimeMs: number };

async function fileAt(root: string, relative: string): Promise<Found | null> {
  const path = resolve(root, `.${relative}`);
  if (path !== root && !path.startsWith(root + sep)) return null;
  const name = path.slice(root.length + 1);
  if (name.split(sep).some((part) => part.startsWith(".")) || HIDDEN.has(name)) return null;
  try {
    const s = await stat(path);
    return s.isFile() ? { path, size: s.size, mtimeMs: s.mtimeMs } : null;
  } catch {
    return null;
  }
}

export function createAssets(directory: string) {
  const root = resolve(directory);
  let rules: HeaderRule[] = [];
  try {
    rules = parseHeaders(readFileSync(join(root, "_headers"), "utf8"));
  } catch {}

  async function fetchAsset(input: Request | string | URL): Promise<Response> {
    const request = input instanceof Request ? input : new Request(input);
    if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405, headers: { allow: "GET, HEAD" } });

    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      return new Response("Bad request", { status: 400 });
    }
    if (pathname.includes("\0")) return new Response("Bad request", { status: 400 });

    let file = await fileAt(root, pathname.endsWith("/") ? `${pathname}index.html` : pathname);
    if (!file && !pathname.endsWith("/")) file = await fileAt(root, `${pathname}/index.html`);
    let fallback = false;
    if (!file) {
      const navigation =
        request.headers.get("sec-fetch-mode") === "navigate" || (request.headers.get("accept") ?? "").includes("text/html") || !extname(pathname);
      if (!navigation) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
      file = await fileAt(root, "/index.html");
      fallback = true;
    }
    if (!file) return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });

    const type = TYPES[extname(file.path).toLowerCase()] ?? "application/octet-stream";
    const headers = new Headers({
      "content-type": type,
      "cache-control": fallback || type.startsWith("text/html") ? "no-cache" : "public, max-age=0, must-revalidate",
      etag: `W/"${file.size.toString(16)}-${Math.floor(file.mtimeMs).toString(16)}"`,
      "last-modified": new Date(file.mtimeMs).toUTCString(),
    });
    for (const rule of rules) if (rule.pattern.test(pathname)) for (const [name, value] of rule.headers) headers.set(name, value);

    const etag = headers.get("etag") as string;
    if (
      request.headers
        .get("if-none-match")
        ?.split(",")
        .some((t) => t.trim() === etag)
    ) {
      headers.delete("content-type");
      return new Response(null, { status: 304, headers });
    }
    headers.set("content-length", String(file.size));
    if (request.method === "HEAD") return new Response(null, { status: 200, headers });
    return new Response(new Uint8Array(await readFile(file.path)), { status: 200, headers });
  }

  return { root, fetch: fetchAsset };
}
