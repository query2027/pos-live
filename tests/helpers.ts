import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import postgres from "postgres";
import { setBindings, sha256, addMonths, monthOf, todayIST } from "../server/core/util.ts";
import { closeDb, setClient } from "../server/db/index.ts";
import assert from "node:assert/strict";

const migrationsDir = join(import.meta.dirname, "../drizzle");

export async function startLocalPg() {
  const pg = await PGlite.create();
  for (const dir of (await readdir(migrationsDir, { withFileTypes: true }))
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort())
    await pg.exec(await readFile(join(migrationsDir, dir, "migration.sql"), "utf8"));
  const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1" });
  await server.start();
  const port = (server as unknown as { server?: { address(): { port: number } } }).server?.address().port ?? 5432;
  const url = `postgres://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
  const numeric = (to: number) => ({ to, from: [to], serialize: (v: unknown) => String(v), parse: (v: string) => Number(v) });
  const sql = postgres(url, { max: 1, prepare: false, onnotice: () => {}, types: { int8: numeric(20), numeric: numeric(1700) } });
  return {
    url,
    sql,
    stop: async () => {
      await sql.end({ timeout: 1 }).catch(() => {});
      await server.stop().catch(() => {});
      await pg.close().catch(() => {});
    },
  };
}

interface TestUser {
  id: string;
  email: string;
  name: string;
}

export interface Client {
  get: (path: string) => Promise<Res>;
  post: (path: string, body?: unknown) => Promise<Res>;
  patch: (path: string, body?: unknown) => Promise<Res>;
  del: (path: string) => Promise<Res>;
  upload: (path: string, bytes: Uint8Array, type: string) => Promise<Res>;
}
export interface Res {
  status: number;
  body: any;
  headers: Headers;
}

function numbered(query: string): string {
  let out = "";
  let n = 0;
  let quote: string | null = null;
  for (const ch of query) {
    if (quote) {
      if (ch === quote) quote = null;
      out += ch;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
    } else if (ch === "?") out += `$${++n}`;
    else out += ch;
  }
  return out;
}

export async function startApp() {
  const pg = await startLocalPg();
  setClient(pg.sql);
  setBindings({
    CRON_SECRET: "test-cron-secret",
    SIGNING_SECRET: "test-signing-secret",
  });

  const { default: api } = await import("../server/api.ts");

  async function sql<T = Record<string, unknown>>(query: string, ...params: unknown[]): Promise<T[]> {
    const rows = await pg.sql.unsafe(numbered(query), params as never[]);
    return [...rows] as unknown as T[];
  }
  async function run(query: string, ...params: unknown[]) {
    if (params.length) await pg.sql.unsafe(numbered(query), params as never[]);
    else await pg.sql.unsafe(query);
  }

  async function call(token: string | null, method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res> {
    const headers: Record<string, string> = { "x-pos-client": "1", ...extra };
    if (token) headers.authorization = `Bearer ${token}`;
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const res = await api.request(path, { method, headers, body: payload });
    const type = res.headers.get("content-type") ?? "";
    const parsed = type.includes("json") ? await res.json() : type.includes("pdf") ? new Uint8Array(await res.arrayBuffer()) : await res.text();
    return { status: res.status, body: parsed, headers: res.headers };
  }

  function signIn(user: TestUser): Client {
    const token = `token-${user.id}-${crypto.randomUUID()}`;
    const ready = (async () => {
      const now = new Date();
      await sql(
        "insert into users (id, email, name, auth_id, created_at, password_changed_at) values (?, ?, ?, 'supabase:test-' || ?, ?, ?) on conflict do nothing",
        user.id,
        user.email,
        user.name,
        user.id,
        now,
        now,
      );
      await sql(
        "insert into sessions (token_hash, user_id, created_at, expires_at, seen_at) values (?, ?, ?, ?, ?)",
        await sha256(token),
        user.id,
        now,
        new Date(now.getTime() + 86_400_000),
        now,
      );
    })();
    const send = async (method: string, p: string, b?: unknown) => {
      await ready;
      return call(token, method, p, b);
    };
    return {
      get: (p) => send("GET", p),
      post: (p, b) => send("POST", p, b ?? {}),
      patch: (p, b) => send("PATCH", p, b ?? {}),
      del: (p) => send("DELETE", p),
      upload: (p, bytes, type) => {
        const form = new FormData();
        form.set("file", new File([new Uint8Array(bytes)], "photo", { type }));
        return send("POST", p, form);
      },
    };
  }

  async function close() {
    setClient(null);
    await closeDb().catch(() => {});
    await pg.stop();
  }

  function sessionToken(res: Res): string {
    const m = /(?:^|[\s,])(?:__Host-)?pos_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "");
    if (!m) throw new Error("no session cookie in the response");
    return decodeURIComponent(m[1]);
  }

  return { api, pg, sql, run, call, signIn, sessionToken, close };
}
export type TestApp = Awaited<ReturnType<typeof startApp>>;

export async function setupWorkspace(app: TestApp, tag = "1") {
  const owner = app.signIn({
    id: `owner-${tag}`,
    email: `owner${tag}@example.in`,
    name: "Asha",
  });
  assert.equal((await owner.post("/api/onboard", { fullName: "Asha" })).status, 200);
  const p = await owner.post("/api/properties", { name: "Lakshmi Nilaya" });
  const unitIds: number[] = [];
  for (const label of ["G-1", "F-1"]) {
    const u = await owner.post("/api/units", {
      propertyId: p.body.id,
      label,
      baseRent: 10000,
    });
    unitIds.push(u.body.id);
  }
  const cur = monthOf(todayIST());
  const t = await owner.post("/api/tenants", {
    fullName: "Ravi",
    unitId: unitIds[0],
    rent: 10000,
    dueDay: 5,
    startDate: `${addMonths(cur, -2)}-01`,
  });
  assert.equal(t.status, 200);
  const tenantId = t.body.id as number;
  const detail = await owner.get(`/api/tenants/${tenantId}`);
  const tenancyId = detail.body.tenancies[0].id as number;
  const inv = await owner.post("/api/invites", { role: "tenant", tenantId });
  assert.equal(inv.status, 200);
  const tenant: Client = app.signIn({
    id: `tenant-${tag}`,
    email: `ravi${tag}@example.in`,
    name: "Ravi",
  });
  assert.equal(
    (
      await tenant.post(`/api/invites/${inv.body.token}/claim`, {
        pin: inv.body.pin,
      })
    ).status,
    200,
  );
  return {
    owner,
    tenant,
    propertyId: p.body.id as number,
    unitIds,
    tenantId,
    tenancyId,
    cur,
  };
}

export async function chargeFor(owner: Client, tenancyId: number, month: string) {
  const ledger = await owner.get("/api/ledger");
  const row = ledger.body.rows.find((r: { tenancyId: number; month: string }) => r.tenancyId === tenancyId && r.month === month);
  assert.ok(row, `no charge for ${month}`);
  return row as {
    id: number;
    month: string;
    amount: number;
    extra: number;
    balance: number;
    paid: number;
    status: string;
  };
}
