import { AsyncLocalStorage } from "node:async_hooks";
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { SQL } from "drizzle-orm";
import { env, NotConfiguredError } from "../core/util.ts";

type Sql = postgres.Sql;
type TxSql = postgres.TransactionSql;

const txStore = new AsyncLocalStorage<TxSql>();
interface RequestScope {
  sql: Sql | null;
  open: () => Sql;
  pending: Promise<unknown>[];
}
const requestStore = new AsyncLocalStorage<RequestScope>();

export function runAfterResponse(work: Promise<unknown>): boolean {
  const scope = requestStore.getStore();
  if (!scope) return false;
  scope.pending.push(work);
  return true;
}

const numberType = (oid: number) => ({
  to: oid,
  from: [oid],
  serialize: (v: unknown) => String(v),
  parse: (v: string) => Number(v),
});

let client: Sql | null = null;
let override: Sql | null = null;

const FOREIGN_PARAMS = ["supa", "pgbouncer", "connection_limit", "pool_timeout"];

function cleanDatabaseUrl(url: string): string {
  try {
    const u = new URL(url);
    let changed = false;
    for (const p of FOREIGN_PARAMS)
      if (u.searchParams.has(p)) {
        u.searchParams.delete(p);
        changed = true;
      }
    return changed ? u.toString() : url;
  } catch {
    return url;
  }
}

function clientOptions(url: string, max: number, plain = false): postgres.Options<Record<string, never>> {
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
  return {
    max,
    idle_timeout: 20,
    connect_timeout: 15,
    prepare: false,
    infer: true,
    ssl: plain || local || /sslmode=disable/.test(url) ? false : "require",
    types: { int8: numberType(20), numeric: numberType(1700) } as never,
    onnotice: () => {},
    connection: { application_name: "pos" },
  };
}

export async function withRequestClient<T>(hyperdriveUrl: string | undefined, fn: () => Promise<T>, waitUntil: (p: Promise<unknown>) => void): Promise<T> {
  const scope: RequestScope = {
    sql: null,
    open: () => {
      const target = cleanDatabaseUrl(hyperdriveUrl ?? connectionString());
      return postgres(target, clientOptions(target, 3, !!hyperdriveUrl));
    },
    pending: [],
  };
  const close = async () => {
    while (scope.pending.length) {
      const batch = scope.pending.splice(0);
      await Promise.allSettled(batch);
    }
    await scope.sql?.end({ timeout: 5 }).catch(() => undefined);
  };
  try {
    return await requestStore.run(scope, fn);
  } finally {
    waitUntil(close());
  }
}

function connectionString(): string {
  const url = env("DATABASE_URL") ?? env("SUPABASE_DB_URL");
  if (!url) throw new NotConfiguredError("DATABASE_URL (the Postgres connection string)");
  return cleanDatabaseUrl(url);
}

function baseClient(): Sql {
  if (override) return override;
  const scoped = requestStore.getStore();
  if (scoped) return (scoped.sql ??= scoped.open());
  if (!client) {
    const url = connectionString();
    client = postgres(url, clientOptions(url, Number(env("DATABASE_POOL_MAX")) || 5));
  }
  return client;
}

function routedClient(base: () => Sql): Sql {
  return new Proxy(function () {} as unknown as Sql, {
    get(_t, prop) {
      if (prop === "unsafe") {
        return (query: string, params?: unknown[], opts?: Record<string, unknown>) =>
          (txStore.getStore() ?? base()).unsafe(query, params as never, {
            ...opts,
            prepare: false,
          });
      }
      const target = base() as unknown as Record<PropertyKey, unknown>;
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
    },
  });
}

type Base = PostgresJsDatabase;

type BatchResult<T extends readonly unknown[]> = {
  -readonly [K in keyof T]: Awaited<T[K]>;
};

interface Db extends Base {
  batch<T extends readonly [unknown, ...unknown[]] | readonly unknown[]>(queries: T): Promise<BatchResult<T>>;
  all<T = Record<string, unknown>>(query: SQL): Promise<T[]>;
  run(query: SQL): Promise<void>;
}

let cached: { base: Sql; db: Db } | null = null;

function build(): Db {
  const d = drizzle({ client: routedClient(baseClient) }) as unknown as Db;
  d.batch = (async (queries: readonly unknown[]) =>
    transaction(async () => {
      const out: unknown[] = [];
      for (const q of queries) out.push(await q);
      return out;
    })) as Db["batch"];
  d.all = async <T>(query: SQL) => [...((await d.execute(query)) as unknown as T[])];
  d.run = async (query: SQL) => {
    await d.execute(query);
  };
  return d;
}

function current(): Db {
  const b = baseClient();
  if (cached?.base !== b) cached = { base: b, db: build() };
  return cached.db;
}

export const db: Db = new Proxy({} as Db, {
  get(_t, prop) {
    const d = current();
    const v = Reflect.get(d, prop, d);
    return typeof v === "function" ? v.bind(d) : v;
  },
});

export const inTransaction = () => !!txStore.getStore();

export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (txStore.getStore()) return fn();
  const result = await baseClient().begin((tx) => txStore.run(tx, fn));
  return result as T;
}

export async function lockRows(table: string, ids: number[]) {
  if (!ids.length) return;
  const tx = txStore.getStore();
  if (!tx) throw new Error("lockRows needs a transaction");
  await tx.unsafe(`select id from "${table.replace(/"/g, "")}" where id = any($1::int[]) order by id for update`, [ids] as never);
}

export function useSharedPool() {
  const url = connectionString();
  setClient(postgres(url, clientOptions(url, Number(env("DATABASE_POOL_MAX")) || 5)));
}

export function setClient(sql: Sql | null) {
  override = sql;
  cached = null;
}

export async function closeDb() {
  const c = override ?? client;
  client = null;
  cached = null;
  if (c) await c.end({ timeout: 5 });
}

export type Tx = Db;
export type Executor = Db;

export * from "./schema.ts";
