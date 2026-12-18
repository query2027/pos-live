import type { SupabaseClient, Session } from "@supabase/supabase-js";
import { api } from "./api";

export interface AuthConfig {
  configured: boolean;
  supabaseUrl: string;
  supabaseAnonKey: string;
  email: boolean;
  signups: boolean;
  minPassword: number;
}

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
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: "pos.supabase.auth",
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
  if (!sb) throw new Error("Sign-in isn't set up on this deployment yet. Ask the owner to add the Supabase settings.");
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

export function returnUrl(extra = ""): string {
  const u = new URL(window.location.href);
  u.hash = "";
  for (const k of ["code", "reset", "recovery"]) u.searchParams.delete(k);
  if (extra) u.searchParams.set(extra, "1");
  return u.toString();
}

export function authMessage(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? "");
  if (/invalid login credentials/i.test(msg)) return "That email and password don't match.";
  if (/email not confirmed/i.test(msg)) return "Confirm your email first: open the link we sent you, then sign in.";
  if (/already registered|already been registered/i.test(msg)) return "That email already has a pOS account. Sign in instead.";
  if (/rate limit|too many/i.test(msg)) return "Too many tries. Wait a few minutes and try again.";
  if (/password should be|weak password/i.test(msg)) return "Choose a longer password (8+ characters, not a common one).";
  if (/failed to fetch|network/i.test(msg)) return "Couldn't reach pOS. Check your connection.";
  return msg || "Something went wrong. Please try again.";
}

export async function completeAuthRedirect(): Promise<{
  recovery: boolean;
  error: string;
  started: boolean;
}> {
  const params = new URLSearchParams(window.location.search);
  const reset = params.get("reset");
  const code = params.get("code");
  const wantsRecovery = params.get("recovery") === "1" || !!reset;
  const failed = params.get("error_description");
  if (failed) {
    cleanAuthParams();
    return { recovery: false, error: failed.replace(/\+/g, " "), started: false };
  }
  if (!reset && !code) return { recovery: false, error: "", started: false };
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
    if (!session)
      return {
        recovery: false,
        error: "This link has expired or was already used. Ask for a new one.",
        started: false,
      };
    await startSession(session);
    return { recovery: wantsRecovery, error: "", started: true };
  } catch (e) {
    return {
      recovery: false,
      error: /expired|invalid/i.test(String((e as Error)?.message)) ? "This link has expired or was already used. Ask for a new one." : authMessage(e),
      started: false,
    };
  } finally {
    cleanAuthParams();
  }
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
    if (changed) window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  } catch {}
}

export async function supabaseSignOut(scope: "local" | "global" = "local") {
  try {
    const sb = await supabase();
    await sb?.auth.signOut({ scope });
  } catch {}
}
