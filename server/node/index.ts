import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createHttps } from "node:https";
import { readFileSync, existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { handle, type PagesEnv } from "../handler.ts";
import { closeDb, useSharedPool } from "../db/index.ts";
import { env, APP_VERSION } from "../core/util.ts";
import { createAssets } from "./static.ts";
import { LOCAL_AUTH_PREFIX, startLocalBackend } from "./localBackend.ts";

for (const file of [".env", ".dev.vars"]) {
  try {
    process.loadEnvFile(file);
  } catch {}
}

const here = import.meta.dirname;
const localMode = process.argv.includes("--local") || /^(1|true|yes)$/i.test(env("LOCAL_MODE") ?? "");
const dataDir = resolve(env("DATA_DIR") ?? "data");
const firstDir = (...paths: string[]) => paths.map((p) => resolve(here, p)).find((p) => existsSync(p));

const staticDir = env("STATIC_DIR") ?? firstDir("dist", "../../dist");
if (!staticDir) throw new Error("The built app (dist/) was not found. Run `npm run build` first, or set STATIC_DIR.");
const migrationsDir = env("MIGRATIONS_DIR") ?? firstDir("drizzle", "../../drizzle");

const assets = createAssets(staticDir);
const bindings: PagesEnv = { ASSETS: { fetch: (input) => assets.fetch(input) } };

const trustProxy = /^(1|true|yes)$/i.test(env("TRUST_PROXY") ?? "");
const port = Number(env("PORT")) || 8787;
const host = env("HOST") ?? "0.0.0.0";

const pending = new Set<Promise<unknown>>();
const waitUntil = (work: Promise<unknown>) => {
  const p = work.catch((e) => console.error("background work failed", e)).finally(() => pending.delete(p));
  pending.add(p);
};

function toRequest(req: IncomingMessage, res: ServerResponse, tls: boolean): Request {
  const proto = trustProxy
    ? String(req.headers["x-forwarded-proto"] ?? "")
        .split(",")[0]
        .trim() || (tls ? "https" : "http")
    : tls
      ? "https"
      : "http";
  const url = new URL(req.url ?? "/", `${proto}://${req.headers.host ?? `localhost:${port}`}`);
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (name.startsWith(":") || value === undefined) continue;
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else headers.set(name, value);
  }
  if (!trustProxy) {
    for (const h of ["cf-connecting-ip", "x-forwarded-for", "x-forwarded-proto", "x-real-ip"]) headers.delete(h);
    if (req.socket.remoteAddress) headers.set("x-real-ip", req.socket.remoteAddress.replace(/^::ffff:/, ""));
  }
  const abort = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) abort.abort();
  });
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(url, {
    method: req.method,
    headers,
    signal: abort.signal,
    ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" } : {}),
  } as RequestInit);
}

async function send(res: ServerResponse, response: Response) {
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  if (!response.body) return void res.end();
  const reader = response.body.getReader();
  res.on("close", () => void reader.cancel().catch(() => {}));
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise<void>((ok) => res.once("drain", ok));
    }
  } catch {}
  res.end();
}

let localAuth: ((request: Request) => Promise<Response>) | null = null;

const listener = (tls: boolean) => async (req: IncomingMessage, res: ServerResponse) => {
  try {
    const request = toRequest(req, res, tls);
    if (localAuth && new URL(request.url).pathname.startsWith(`${LOCAL_AUTH_PREFIX}/`)) return await send(res, await localAuth(request));
    await send(res, await handle(request, bindings, waitUntil));
  } catch (e) {
    console.error("request failed", e);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Something went wrong." }));
  }
};

async function runMigrations() {
  const url = env("DATABASE_URL_UNPOOLED") ?? env("DATABASE_URL");
  if (!url) throw new Error("Set DATABASE_URL (or DATABASE_URL_UNPOOLED) to run migrations.");
  if (!migrationsDir) throw new Error("The drizzle/ migrations folder was not found. Set MIGRATIONS_DIR.");
  const sql = postgres(url, { max: 1, onnotice: () => {}, ssl: /sslmode=disable|@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : "require" });
  try {
    await migrate(drizzle({ client: sql }), { migrationsFolder: migrationsDir });
    console.log("Database migrations are up to date.");
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function scheduleDaily() {
  const secret = env("CRON_SECRET");
  if (!secret || /^(0|false|off|no)$/i.test(env("DAILY_CRON") ?? "")) return undefined;
  let timer: NodeJS.Timeout;
  const arm = () => {
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 30));
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    timer = setTimeout(async () => {
      try {
        const request = new Request("http://localhost/api/cron/daily", { method: "POST", headers: { authorization: `Bearer ${secret}` } });
        const res = await handle(request, bindings, waitUntil);
        if (!res.ok) console.error(`Daily cycle failed: HTTP ${res.status}`);
      } catch (e) {
        console.error("Daily cycle failed", e);
      }
      arm();
    }, next.getTime() - now.getTime());
    timer.unref();
  };
  arm();
  return () => clearTimeout(timer);
}

async function main() {
  let stopLocal: (() => Promise<void>) | undefined;
  if (localMode) {
    const local = await startLocalBackend(dataDir);
    localAuth = (request) => local.auth.handle(request);
    stopLocal = local.stop;
    await runMigrations();
  } else if (process.argv.includes("--migrate") || /^(1|true|yes)$/i.test(env("MIGRATE") ?? "")) await runMigrations();
  if (process.argv.includes("--migrate-only")) return;
  useSharedPool();

  const keyFile = env("TLS_KEY");
  const certFile = env("TLS_CERT");
  const tls = !!(keyFile && certFile);
  const server = tls ? createHttps({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, listener(true)) : createHttp(listener(false));
  server.keepAliveTimeout = 65_000;

  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(port, host, ok);
  });
  const scheme = tls ? "https" : "http";
  console.log(`pOS v${APP_VERSION} is running${localMode ? " in LOCAL DEMO mode" : ""}`);
  if (localMode) console.log(`  Local mode: your data is in ${dataDir}. Nothing connects to Supabase.`);
  console.log(`  on this device:  ${scheme}://localhost:${port}`);
  if (host === "0.0.0.0" || host === "::")
    for (const list of Object.values(networkInterfaces()))
      for (const a of list ?? []) if (a.family === "IPv4" && !a.internal) console.log(`  on your network: ${scheme}://${a.address}:${port}`);
  if (!tls) console.log("  Note: browsers only allow install, camera and offline mode on localhost or https.");

  const stopDaily = scheduleDaily();
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log("Shutting down...");
    stopDaily?.();
    server.close();
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 10_000).unref();
    await Promise.allSettled([...pending]);
    await closeDb().catch(() => {});
    await stopLocal?.();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
