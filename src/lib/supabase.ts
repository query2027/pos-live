import type { SupabaseClient, Session } from "@supabase/supabase-js";
import { api } from "./api";
import { authCopy, authReportMessage, AuthUnavailableError, linkErrorCode, AUTH_COPY, type AuthErrorCode } from "./authCopy";
import { reportClientError } from "./clientErrors";
import { browserStore, type Store } from "./sync/launch";

export interface AuthConfig {
  configured: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
  email: boolean;
  signups: boolean;
  minPassword: number;
}

const STORAGE_KEY = "pos.supabase.auth";

const memory = new Map<string, string>();
const isLinkCode = (key: string) => key.endsWith("-code-verifier");
const tokenStore: Store = {
  getItem: (key) => (isLinkCode(key) ? browserStore.getItem(key) : (memory.get(key) ?? null)),
  setItem: (key, value) => void (isLinkCode(key) ? browserStore.setItem(key, value) : memory.set(key, value)),
  removeItem: (key) => void (isLinkCode(key) ? browserStore.removeItem(key) : memory.delete(key)),
};

for (const key of [STORAGE_KEY, `${STORAGE_KEY}-user`]) browserStore.removeItem(key);

let config: Promise<AuthConfig> | null = null;
let client: Promise<SupabaseClient | null> | null = null;

export function authConfig(): Promise<AuthConfig> {
  config ??= api<AuthConfig>("/api/auth/config").catch((e) => {
    config = null;
    throw e;
  });
  return config;
}

function supabase(): Promise<SupabaseClient | null> {
  client ??= (async () => {
    const cfg = await authConfig();
    if (!cfg.configured || !cfg.supabaseUrl || !cfg.supabaseAnonKey) return null;
    const { createClient } = await import("@supabase/supabase-js");
    return createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
      auth: {
        flowType: "pkce",
        persistSession: true,
        autoRefreshToken: false,
        detectSessionInUrl: true,
        storageKey: STORAGE_KEY,
        storage: tokenStore,
      },
    });
  })().catch((e) => {
    client = null;
    throw e;
  });
  return client;
}

export async function requireSupabase(): Promise<SupabaseClient> {
  const sb = await supabase();
  if (!sb) throw new AuthUnavailableError();
  return sb;
}

function inviteFromPath(): string {
  return window.location.pathname.startsWith("/join/") ? (window.location.pathname.split("/")[2] ?? "") : "";
}

export async function startSession(session: Session, extra: { name?: string } = {}): Promise<void> {
  await api("/api/auth/session", {
    body: {
      accessToken: session.access_token,
      name: extra.name ?? "",
      invite: inviteFromPath(),
    },
  });
}

export async function confirmPassword(email: string, password: string): Promise<void> {
  const sb = await requireSupabase();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  try {
    await api("/api/account/confirm", { body: { accessToken: data.session.access_token } });
  } finally {
    void supabaseSignOut();
  }
}

export function returnUrl(extra = ""): string {
  const u = new URL(window.location.href);
  u.hash = "";
  for (const k of ["code", "reset", "recovery"]) u.searchParams.delete(k);
  if (extra) u.searchParams.set(extra, "1");
  return u.toString();
}

export function reportAuthError(e: unknown, where: string) {
  reportClientError({ kind: "error", message: authReportMessage(e, where) });
}

export type LinkKind = "confirm" | "reset";

export interface RedirectResult {
  recovery: boolean;
  error: string;
  errorCode: AuthErrorCode | "";
  link: LinkKind | null;
  started: boolean;
}

export async function completeAuthRedirect(): Promise<RedirectResult> {
  const params = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const reset = params.get("reset");
  const code = params.get("code");
  const wantsRecovery = params.get("recovery") === "1" || !!reset;
  const link: LinkKind = wantsRecovery ? "reset" : "confirm";
  const failed = linkErrorCode(params) ?? linkErrorCode(hash);
  const fail = (c: AuthErrorCode): RedirectResult => ({
    recovery: false,
    error: AUTH_COPY[c].message,
    errorCode: c,
    link: AUTH_COPY[c].action === "newLink" ? link : null,
    started: false,
  });
  if (failed) {
    cleanAuthParams();
    if (failed === "unknown") reportAuthError({ name: "LinkError", code: params.get("error_code") ?? hash.get("error_code") ?? "" }, "link");
    return fail(failed);
  }
  if (!reset && !code) return { recovery: false, error: "", errorCode: "", link: null, started: false };
  try {
    const sb = await requireSupabase();
    let session: Session | null = null;
    if (reset) {
      const { data, error } = await sb.auth.verifyOtp({
        token_hash: reset,
        type: "recovery",
      });
      if (error) throw error;
      session = data.session;
    } else {
      const { data, error } = await sb.auth.getSession();
      if (error) throw error;
      session = data.session;
    }
    if (!session) return fail("otp_expired");
    await startSession(session);
    if (!wantsRecovery) void supabaseSignOut();
    return { recovery: wantsRecovery, error: "", errorCode: "", link: null, started: true };
  } catch (e) {
    const copy = authCopy(e);
    const status = (e as { status?: unknown })?.status;
    if (copy.code === "unknown" && (status === 401 || status === 403 || status === 400)) return fail("otp_expired");
    if (copy.report) reportAuthError(e, "link");
    return fail(copy.code);
  } finally {
    cleanAuthParams();
  }
}

export async function sendNewLink(kind: LinkKind, email: string): Promise<void> {
  const sb = await requireSupabase();
  const { error } =
    kind === "reset"
      ? await sb.auth.resetPasswordForEmail(email, { redirectTo: returnUrl("recovery") })
      : await sb.auth.resend({ type: "signup", email, options: { emailRedirectTo: returnUrl() } });
  if (error) throw error;
}

function cleanAuthParams() {
  try {
    const u = new URL(window.location.href);
    let changed = false;
    for (const k of ["reset", "code", "recovery", "error", "error_code", "error_description"])
      if (u.searchParams.has(k)) {
        u.searchParams.delete(k);
        changed = true;
      }
    if (/(?:^#|&)error(?:_code|_description)?=/.test(u.hash)) {
      u.hash = "";
      changed = true;
    }
    if (changed) window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  } catch {}
}

export async function supabaseSignOut() {
  if (!client) return;
  try {
    const sb = await client;
    await sb?.auth.signOut({ scope: "local" });
  } catch {}
}
