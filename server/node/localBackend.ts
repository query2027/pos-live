import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createLocalAuth } from "./localAuth.ts";

const LOCAL_AUTH_ORIGIN = "http://local-auth.invalid";
export const LOCAL_AUTH_PREFIX = "/_supabase";

interface Secrets {
  jwt: string;
  signing: string;
  cron: string;
  service: string;
  anon: string;
}

function loadSecrets(dir: string): Secrets {
  const file = join(dir, "secrets.json");
  try {
    if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as Secrets;
  } catch {}
  const make = () => randomBytes(32).toString("hex");
  const fresh: Secrets = { jwt: make(), signing: make(), cron: make(), service: make(), anon: make() };
  writeFileSync(file, JSON.stringify(fresh, null, 2), { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {}
  return fresh;
}

export async function startLocalBackend(dataDir: string) {
  mkdirSync(dataDir, { recursive: true });
  const secrets = loadSecrets(dataDir);

  const { PGlite } = await import("@electric-sql/pglite");
  const { PGLiteSocketServer } = await import("@electric-sql/pglite-socket");
  const pg = await PGlite.create(join(dataDir, "db"));
  const socket = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1" });
  await socket.start();
  const address = (socket as unknown as { server?: { address(): { port: number } } }).server?.address();
  const port = address?.port ?? Number(/:(\d+)$/.exec(socket.getServerConn())?.[1]);
  if (!port) throw new Error("The local database did not start.");

  for (const name of ["DATABASE_URL_UNPOOLED", "SUPABASE_DB_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"]) delete process.env[name];
  Object.assign(process.env, {
    DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
    DATABASE_POOL_MAX: "1",
    SIGNING_SECRET: secrets.signing,
    CRON_SECRET: secrets.cron,
    SUPABASE_URL: `${LOCAL_AUTH_ORIGIN}${LOCAL_AUTH_PREFIX}`,
    SUPABASE_ANON_KEY: secrets.anon,
    SUPABASE_SERVICE_ROLE_KEY: secrets.service,
    LOCAL_AUTH: "1",
  });

  const auth = createLocalAuth({ dir: dataDir, jwtSecret: secrets.jwt, serviceKey: secrets.service, anonKey: secrets.anon });

  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const request = new Request(input as Request, init);
    return request.url.startsWith(LOCAL_AUTH_ORIGIN) ? auth.handle(request) : realFetch(input as Request, init);
  }) as typeof fetch;

  return {
    auth,
    stop: async () => {
      await socket.stop().catch(() => {});
      await pg.close().catch(() => {});
    },
  };
}
