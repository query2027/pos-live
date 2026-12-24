import { env, NotConfiguredError, UpstreamError } from "./util.ts";

export interface SupabaseUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
  name: string;
}

export function supabaseUrl(): string | undefined {
  return env("SUPABASE_URL")?.replace(/\/+$/, "");
}
export const supabaseAnonKey = () => env("SUPABASE_ANON_KEY") ?? env("SUPABASE_PUBLISHABLE_KEY");
const serviceKey = () => env("SUPABASE_SERVICE_ROLE_KEY") ?? env("SUPABASE_SECRET_KEY");

export const authConfigured = () => !!supabaseUrl() && !!supabaseAnonKey();
export const adminConfigured = () => !!supabaseUrl() && !!serviceKey();

type Lookup = (accessToken: string) => Promise<SupabaseUser | null>;
let lookupOverride: Lookup | null = null;
export function setSupabaseUserLookup(fn: Lookup | null) {
  lookupOverride = fn;
}

const TIMEOUT_MS = 10_000;

export async function supabaseUser(accessToken: string): Promise<SupabaseUser | null> {
  if (lookupOverride) return lookupOverride(accessToken);
  const url = supabaseUrl();
  const key = supabaseAnonKey();
  if (!url || !key) throw new NotConfiguredError("Supabase Auth (SUPABASE_URL, SUPABASE_ANON_KEY)");
  const res = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: key, authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 401 || res.status === 403) return null;
  if (!res.ok) throw new UpstreamError("Supabase Auth", res.status);
  const u = (await res.json()) as {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    user_metadata?: Record<string, unknown>;
  };
  if (!u.id || !u.email) return null;
  const meta = u.user_metadata ?? {};
  const name = [meta.name, meta.full_name].find((v): v is string => typeof v === "string" && !!v.trim()) ?? "";
  return {
    id: u.id,
    email: u.email.trim().toLowerCase(),
    emailConfirmed: !!u.email_confirmed_at,
    name: name.trim().slice(0, 80),
  };
}

function adminHeaders(extra: Record<string, string> = {}) {
  const key = serviceKey();
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
  return { apikey: key, authorization: `Bearer ${key}`, ...extra };
}

export async function recoveryToken(email: string): Promise<string | null> {
  const res = await fetch(`${supabaseUrl()}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: adminHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ type: "recovery", email }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404 || res.status === 422) return null;
  if (!res.ok) throw new UpstreamError("Supabase generate_link", res.status);
  const data = (await res.json()) as {
    hashed_token?: string;
    properties?: { hashed_token?: string };
  };
  return data.properties?.hashed_token ?? data.hashed_token ?? null;
}

const bucket = () => env("SUPABASE_STORAGE_BUCKET") ?? "photos";
const objectUrl = (key: string) => `${supabaseUrl()}/storage/v1/object/${encodeURIComponent(bucket())}/${key.split("/").map(encodeURIComponent).join("/")}`;

export const storageConfigured = () => adminConfigured();

export async function storagePut(key: string, bytes: ArrayBuffer, contentType: string): Promise<void> {
  const res = await fetch(objectUrl(key), {
    method: "POST",
    headers: adminHeaders({
      "content-type": contentType,
      "x-upsert": "true",
      "cache-control": "max-age=31536000",
    }),
    body: bytes,
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new UpstreamError("Supabase Storage upload", res.status);
}

export async function storageGet(key: string): Promise<ArrayBuffer | null> {
  const res = await fetch(objectUrl(key), {
    headers: adminHeaders(),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new UpstreamError("Supabase Storage", res.status);
  return res.arrayBuffer();
}

export async function ensureBucket(): Promise<void> {
  const res = await fetch(`${supabaseUrl()}/storage/v1/bucket`, {
    method: "POST",
    headers: adminHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ id: bucket(), name: bucket(), public: false }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok && res.status !== 400 && res.status !== 409) throw new UpstreamError("Supabase Storage bucket", res.status);
}

export async function bucketState(): Promise<"private" | "public" | "missing"> {
  const res = await fetch(`${supabaseUrl()}/storage/v1/bucket/${encodeURIComponent(bucket())}`, {
    headers: adminHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 404 || res.status === 400) {
    await res.body?.cancel().catch(() => {});
    return "missing";
  }
  if (!res.ok) throw new UpstreamError("Supabase Storage bucket check", res.status);
  const b = (await res.json()) as { public?: boolean };
  return b.public === false ? "private" : "public";
}

type AuthUserDeleter = (id: string) => Promise<void>;
let deleterOverride: AuthUserDeleter | null = null;
export function setAuthUserDeleter(fn: AuthUserDeleter | null) {
  deleterOverride = fn;
}

export async function deleteAuthUser(id: string): Promise<void> {
  if (deleterOverride) return deleterOverride(id);
  if (!adminConfigured()) throw new Error("the Supabase service role key is not set, so the sign-in can't be removed yet");
  const res = await fetch(`${supabaseUrl()}/auth/v1/admin/users/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: adminHeaders(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  await res.body?.cancel().catch(() => {});
  if (res.status === 404) return;
  if (!res.ok) throw new UpstreamError("Supabase delete user", res.status);
}

export async function storageRemove(keys: string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += 100) {
    const res = await fetch(`${supabaseUrl()}/storage/v1/object/${encodeURIComponent(bucket())}`, {
      method: "DELETE",
      headers: adminHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ prefixes: keys.slice(i, i + 100) }),
      signal: AbortSignal.timeout(20_000),
    });
    await res.body?.cancel().catch(() => {});
    if (!res.ok && res.status !== 404) throw new UpstreamError("Supabase Storage delete", res.status);
  }
}
