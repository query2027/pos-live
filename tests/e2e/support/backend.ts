import type { Page, Route } from "@playwright/test";
import { startLocalPg } from "../../helpers.ts";
import { setClient, closeDb } from "../../../server/db/index.ts";
import { setBindings, sha256 } from "../../../server/core/util.ts";
import { setAuthUserDeleter, setSupabaseUserLookup } from "../../../server/core/supabase.ts";
import { shiftNodeClock } from "./clock.ts";

export const SUPABASE_URL = "https://supabase.e2e.test";
export const BINDINGS = {
  CRON_SECRET: "e2e-cron-secret",
  SIGNING_SECRET: "e2e-signing-secret",
  SUPABASE_URL,
  SUPABASE_ANON_KEY: "e2e-anon-key",
};

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function fakeJwt(user: { id: string; email: string; name?: string }) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: user.id, email: user.email, name: user.name ?? "", exp, aud: "authenticated" })}.e2e`;
}

function readJwt(token: string) {
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as { sub?: string; email?: string; name?: string };
    if (!p.sub || !p.email) return null;
    return { id: p.sub, email: p.email.toLowerCase(), emailConfirmed: true, name: p.name ?? "" };
  } catch {
    return null;
  }
}

export interface Person {
  id: string;
  email: string;
  name: string;
  token: string;
}

export async function startBackend() {
  shiftNodeClock();
  const pg = await startLocalPg();
  setClient(pg.sql);
  setBindings(BINDINGS);
  setSupabaseUserLookup(async (token) => readJwt(token));
  const removedSignIns: string[] = [];
  setAuthUserDeleter(async (id) => void removedSignIns.push(id));
  const { default: api } = await import("../../../server/api.ts");

  async function call<T = any>(token: string | null, method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const headers: Record<string, string> = { "x-pos-client": "1" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await api.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {}
    return { status: res.status, body: parsed as T };
  }

  async function must<T = any>(token: string, method: string, path: string, body?: unknown): Promise<T> {
    const r = await call<T>(token, method, path, body);
    if (r.status >= 400) throw new Error(`${method} ${path} answered ${r.status}: ${JSON.stringify(r.body)}`);
    return r.body;
  }

  async function person(id: string, email: string, name: string): Promise<Person> {
    const token = `e2e-session-${id}`;
    const now = new Date();
    await pg.sql`insert into users (id, email, name, auth_id, created_at, password_changed_at)
      values (${id}, ${email}, ${name}, ${`supabase:${id}`}, ${now}, ${new Date(now.getTime() - 60_000)}) on conflict do nothing`;
    await pg.sql`insert into sessions (token_hash, user_id, created_at, expires_at, seen_at)
      values (${await sha256(token)}, ${id}, ${now}, ${new Date(now.getTime() + 86_400_000)}, ${now})`;
    return { id, email, name, token };
  }

  async function owner(): Promise<Person> {
    const p = await person("u_e2e_owner", "asha@example.in", "Asha Rao");
    await must(p.token, "POST", "/api/onboard", { fullName: "Asha Rao", phone: "9845012345", upiId: "asha@okhdfcbank", seed: true });
    return p;
  }

  async function tenant(ownerToken: string): Promise<Person & { tenantName: string }> {
    const ledger = await must<{ rows: { tenantId: number; tenantName: string; balance: number }[] }>(ownerToken, "GET", "/api/ledger");
    const owing = ledger.rows.find((r) => r.balance > 0) ?? ledger.rows[0];
    const inv = await must<{ token: string; pin: string }>(ownerToken, "POST", "/api/invites", { role: "tenant", tenantId: owing.tenantId });
    const p = await person("u_e2e_tenant", "tenant@example.in", owing.tenantName);
    await must(p.token, "POST", `/api/invites/${inv.token}/claim`, { pin: inv.pin });
    return { ...p, tenantName: owing.tenantName };
  }

  async function reset() {
    const tables = await pg.sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public'`;
    if (tables.length) await pg.sql.unsafe(`truncate ${tables.map((t) => `"${t.tablename}"`).join(", ")} restart identity cascade`);
    setBindings(BINDINGS);
    removedSignIns.length = 0;
  }

  async function routeApi(page: Page) {
    await page.route("**/api/**", async (route: Route) => {
      const req = route.request();
      const url = new URL(req.url());
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(await req.allHeaders())) if (!k.startsWith(":") && k !== "host" && k !== "content-length") headers[k] = v;
      const body = req.postDataBuffer();
      const res = await api.request(url.pathname + url.search, { method: req.method(), headers, body: body ? new Uint8Array(body) : undefined });
      const out: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        if (k !== "set-cookie") out[k] = v;
      });
      const cookies = res.headers.getSetCookie();
      if (cookies.length) out["set-cookie"] = cookies.join("\n");
      await route.fulfill({ status: res.status, headers: out, body: Buffer.from(await res.arrayBuffer()) });
    });
  }

  async function stop() {
    setSupabaseUserLookup(null);
    setAuthUserDeleter(null);
    setClient(null);
    await closeDb().catch(() => {});
    await pg.stop();
  }

  return { api, sql: pg.sql, call, must, person, owner, tenant, reset, routeApi, stop, removedSignIns };
}

export type Backend = Awaited<ReturnType<typeof startBackend>>;
