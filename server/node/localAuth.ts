import { createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { MIN_PASSWORD } from "../../shared/validate.ts";

interface LocalUser {
  id: string;
  email: string;
  hash: string;
  salt: string;
  meta: Record<string, unknown>;
  pwv: number;
  createdAt: string;
  updatedAt: string;
}

const ACCESS_TTL = 3600;
const REFRESH_TTL = 60 * 86400;
const LINK_TTL = 3600;

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
const unb64 = <T>(s: string): T | null => {
  try {
    return JSON.parse(Buffer.from(s, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
};
const derive = (password: string, salt: string) =>
  new Promise<string>((ok, fail) => scrypt(password, salt, 32, (e, key) => (e ? fail(e) : ok(key.toString("hex")))));
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const fail = (status: number, code: string, msg: string) => json({ code: status, error_code: code, msg }, status);

export function createLocalAuth(options: { dir: string; jwtSecret: string; serviceKey: string; anonKey: string }) {
  const file = join(options.dir, "auth-users.json");
  const users = new Map<string, LocalUser>();
  try {
    if (existsSync(file)) for (const u of JSON.parse(readFileSync(file, "utf8")) as LocalUser[]) users.set(u.id, u);
  } catch (e) {
    console.error("Could not read data/auth-users.json; starting with no local accounts.", e);
  }
  let writing: Promise<unknown> = Promise.resolve();
  const save = () =>
    (writing = writing.then(async () => {
      await writeFile(`${file}.tmp`, JSON.stringify([...users.values()], null, 2), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    }));

  const sign = (body: string) => createHmac("sha256", options.jwtSecret).update(body).digest("base64url");
  const seal = (kind: string, payload: object) => {
    const body = `${kind}.${b64(payload)}`;
    return `${body}.${sign(body)}`;
  };
  const open = <T extends { exp: number }>(kind: string, token: string): T | null => {
    const [k, payload, sig] = token.split(".");
    if (k !== kind || !payload || !sig || !same(sig, sign(`${k}.${payload}`))) return null;
    const data = unb64<T>(payload);
    return data && data.exp > Date.now() / 1000 ? data : null;
  };
  const jwt = (u: LocalUser, now: number) => {
    const head = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const body = b64({
      aud: "authenticated",
      exp: now + ACCESS_TTL,
      iat: now,
      iss: "pos-local",
      sub: u.id,
      email: u.email,
      role: "authenticated",
      aal: "aal1",
      session_id: u.id,
    });
    return `${head}.${body}.${sign(`${head}.${body}`)}`;
  };
  const bearerUser = (req: Request): LocalUser | null => {
    const token = /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? "";
    const [head, body, sig] = token.split(".");
    if (!head || !body || !sig || !same(sig, sign(`${head}.${body}`))) return null;
    const claims = unb64<{ sub: string; exp: number }>(body);
    return claims && claims.exp > Date.now() / 1000 ? (users.get(claims.sub) ?? null) : null;
  };

  const publicUser = (u: LocalUser) => ({
    id: u.id,
    aud: "authenticated",
    role: "authenticated",
    email: u.email,
    email_confirmed_at: u.createdAt,
    confirmed_at: u.createdAt,
    phone: "",
    app_metadata: { provider: "email", providers: ["email"] },
    user_metadata: u.meta,
    identities: [],
    created_at: u.createdAt,
    updated_at: u.updatedAt,
  });
  const session = (u: LocalUser) => {
    const now = Math.floor(Date.now() / 1000);
    return {
      access_token: jwt(u, now),
      token_type: "bearer",
      expires_in: ACCESS_TTL,
      expires_at: now + ACCESS_TTL,
      refresh_token: seal("r", { sub: u.id, pwv: u.pwv, exp: now + REFRESH_TTL }),
      user: publicUser(u),
    };
  };
  const byEmail = (email: string) => [...users.values()].find((u) => u.email === email);
  const readBody = async (req: Request) => {
    try {
      const b = (await req.json()) as unknown;
      return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const isAdmin = (req: Request) => {
    const key = text(req.headers.get("apikey")) || /^Bearer (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] || "";
    return key.length > 0 && same(key, options.serviceKey);
  };

  async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/^\/_supabase/, "").replace(/\/+$/, "");
    const method = req.method;

    if (path === "/auth/v1/settings") return json({ external: { email: true }, disable_signup: false, mailer_autoconfirm: true });

    if (path === "/auth/v1/signup" && method === "POST") {
      const b = await readBody(req);
      const email = text(b.email).toLowerCase();
      const password = typeof b.password === "string" ? b.password : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(422, "validation_failed", "Unable to validate email address: invalid format");
      if (password.length < MIN_PASSWORD) return fail(422, "weak_password", `Password should be at least ${MIN_PASSWORD} characters.`);
      if (byEmail(email)) return fail(422, "user_already_exists", "User already registered");
      const salt = randomBytes(16).toString("hex");
      const now = new Date().toISOString();
      const u: LocalUser = {
        id: randomUUID(),
        email,
        salt,
        hash: await derive(password, salt),
        meta: b.data && typeof b.data === "object" ? (b.data as Record<string, unknown>) : {},
        pwv: 1,
        createdAt: now,
        updatedAt: now,
      };
      users.set(u.id, u);
      await save();
      return json(session(u));
    }

    if (path === "/auth/v1/token" && method === "POST") {
      const b = await readBody(req);
      const grant = url.searchParams.get("grant_type");
      if (grant === "password") {
        const u = byEmail(text(b.email).toLowerCase());
        const ok = u && same(await derive(typeof b.password === "string" ? b.password : "", u.salt), u.hash);
        return ok ? json(session(u)) : fail(400, "invalid_credentials", "Invalid login credentials");
      }
      if (grant === "refresh_token") {
        const t = open<{ sub: string; pwv: number; exp: number }>("r", text(b.refresh_token));
        const u = t && users.get(t.sub);
        return u && u.pwv === t.pwv ? json(session(u)) : fail(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
      }
      return fail(400, "validation_failed", "unsupported grant_type");
    }

    if (path === "/auth/v1/user") {
      const u = bearerUser(req);
      if (!u) return fail(401, "bad_jwt", "invalid JWT: unable to parse or verify signature");
      if (method === "GET") return json(publicUser(u));
      if (method === "PUT") {
        const b = await readBody(req);
        if (typeof b.password === "string") {
          if (b.password.length < MIN_PASSWORD) return fail(422, "weak_password", `Password should be at least ${MIN_PASSWORD} characters.`);
          u.salt = randomBytes(16).toString("hex");
          u.hash = await derive(b.password, u.salt);
          u.pwv += 1;
        }
        if (b.data && typeof b.data === "object") u.meta = { ...u.meta, ...(b.data as Record<string, unknown>) };
        u.updatedAt = new Date().toISOString();
        await save();
        return json(publicUser(u));
      }
    }

    if (path === "/auth/v1/logout" && method === "POST") return new Response(null, { status: 204 });
    if (path === "/auth/v1/recover" && method === "POST") return json({});

    if (path === "/auth/v1/verify" && method === "POST") {
      const b = await readBody(req);
      const t = open<{ sub: string; pwv: number; exp: number }>("t", text(b.token_hash));
      const u = t && users.get(t.sub);
      if (!u || u.pwv !== t.pwv || b.type !== "recovery") return fail(403, "otp_expired", "Email link is invalid or has expired");
      return json(session(u));
    }

    if (path.startsWith("/auth/v1/admin/")) {
      if (!isAdmin(req)) return fail(401, "not_admin", "This endpoint requires a service_role key");
      if (path === "/auth/v1/admin/generate_link" && method === "POST") {
        const u = byEmail(text((await readBody(req)).email).toLowerCase());
        if (!u) return fail(404, "user_not_found", "User not found");
        const hashed = seal("t", { sub: u.id, pwv: u.pwv, exp: Math.floor(Date.now() / 1000) + LINK_TTL });
        return json({ hashed_token: hashed, properties: { hashed_token: hashed } });
      }
      const del = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(path);
      if (del && method === "DELETE") {
        users.delete(del[1]);
        await save();
        return json({});
      }
    }

    return fail(404, "not_found", "Not found");
  }

  return { handle, anonKey: options.anonKey };
}
