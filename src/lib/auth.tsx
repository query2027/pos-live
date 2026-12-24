import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, ApiError, clearCache, restoreSnapshot } from "./api";
import { browserStore, clearLaunch, hasAuthParams, keepStorage, readMe, writeMe } from "./sync/launch";
import { isStandalone } from "./ui/install";
import { setLocale } from "./i18n";
import { startOutbox, stopOutbox } from "./sync/outbox";
import { completeAuthRedirect, supabaseSignOut, type LinkKind } from "./supabase";

type Role = "owner" | "staff" | "tenant";
interface Me {
  user: { id: string; email: string; name: string };
  profile: {
    id: string;
    role: Role;
    fullName: string;
    phone: string;
    email: string;
    upiId: string;
    locale?: "en" | "hi";
  } | null;
  ownerName?: string;
}
type Status = "loading" | "signedOut" | "setup" | "ready" | "error" | "signOutPending";
interface AuthState {
  status: Status;
  me: Me | null;
  error: string;
  errorCode: string;
  notice: string;
  noticeLink: LinkKind | null;
  clearNotice: () => void;
  recovery: string;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  clearRecovery: () => void;
  signedIn: () => Promise<void>;
}

const SIGN_OUT_KEY = "pos.auth.signout-pending";

const Ctx = createContext<AuthState>(null!);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [boot] = useState(() => {
    if (browserStore.getItem(SIGN_OUT_KEY) || hasAuthParams(window.location.hash, window.location.search)) return null;
    const remembered = readMe<Me>(browserStore);
    if (!remembered?.profile) return null;
    restoreSnapshot(remembered.user.id);
    setLocale(remembered.profile.locale);
    return remembered;
  });
  const [status, setStatus] = useState<Status>(boot ? "ready" : "loading");
  const [me, setMe] = useState<Me | null>(boot);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeLink, setNoticeLink] = useState<LinkKind | null>(null);
  const [recovery, setRecovery] = useState("");

  const meRef = useRef<Me | null>(boot);
  const put = useCallback((m: Me | null) => {
    meRef.current = m;
    setMe(m);
  }, []);

  const pending = useRef(browserStore.getItem(SIGN_OUT_KEY) === "1");
  const signOutRequest = useRef<Promise<void> | null>(null);
  const sessionEpoch = useRef(0);

  const finishSignOut = useCallback(() => {
    if (signOutRequest.current) return signOutRequest.current;
    signOutRequest.current = (async () => {
      try {
        await import("./push").then((m) => m.disablePush()).catch(() => undefined);
        await supabaseSignOut();
        const result = await api<{ ok: boolean }>("/api/auth/signout", {
          method: "POST",
        });
        if (result?.ok !== true) throw new Error("Sign-out was not confirmed.");
        browserStore.removeItem(SIGN_OUT_KEY);
        pending.current = false;
        setStatus("signedOut");
      } catch {
        setStatus("signOutPending");
      } finally {
        signOutRequest.current = null;
      }
    })();
    return signOutRequest.current;
  }, []);

  const refresh = useCallback(async () => {
    if (pending.current) return finishSignOut();
    const epoch = sessionEpoch.current;
    try {
      const m = await api<Me>("/api/me");
      if (epoch !== sessionEpoch.current) return;
      if (meRef.current && meRef.current.user.id !== m.user.id) {
        clearCache();
      }
      if (m.profile) {
        restoreSnapshot(m.user.id);
        writeMe(browserStore, m);
        setLocale(m.profile.locale);
      } else {
        clearLaunch(browserStore);
      }
      put(m);
      setStatus(m.profile ? "ready" : "setup");
    } catch (e) {
      if (epoch !== sessionEpoch.current) return;
      if (e instanceof ApiError && e.status === 401) {
        if (meRef.current) clearCache();
        else clearLaunch(browserStore);
        put(null);
        setStatus("signedOut");
      } else if (!meRef.current) {
        setError(e instanceof Error ? e.message : "Couldn't load your account.");
        setErrorCode(e instanceof ApiError ? (e.code ?? "") : "");
        setStatus("error");
      }
    }
  }, [finishSignOut, put]);

  useEffect(() => {
    let live = true;
    (async () => {
      const link = await completeAuthRedirect();
      if (!live) return;
      if (link.recovery) setRecovery("1");
      if (link.error) {
        setNotice(link.error);
        setNoticeLink(link.link);
      }
      if (link.started) {
        clearCache();
        put(null);
      }
      await refresh();
    })();
    return () => {
      live = false;
    };
  }, [refresh, put]);

  useEffect(() => {
    const online = () => {
      if (pending.current) void finishSignOut();
    };
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, [finishSignOut]);

  const outboxUser = status === "ready" && me?.profile ? me.user.id : null;
  useEffect(() => {
    if (outboxUser) void startOutbox(outboxUser);
    else if (status !== "loading") stopOutbox(status !== "error");
  }, [outboxUser, status]);

  useEffect(() => {
    if (outboxUser && typeof navigator !== "undefined") void keepStorage(navigator.storage, browserStore, isStandalone());
  }, [outboxUser]);

  const signedIn = useCallback(async () => {
    clearCache();
    put(null);
    await refresh();
    import("./push").then((m) => m.resyncPush()).catch(() => undefined);
  }, [put, refresh]);

  const signOut = useCallback(async () => {
    sessionEpoch.current++;
    pending.current = true;
    browserStore.setItem(SIGN_OUT_KEY, "1");
    stopOutbox();
    clearCache();
    put(null);
    setStatus("loading");
    await finishSignOut();
  }, [finishSignOut, put]);

  const value = useMemo(
    () => ({
      status,
      me,
      error,
      errorCode,
      notice,
      noticeLink,
      clearNotice: () => {
        setNotice("");
        setNoticeLink(null);
      },
      recovery,
      refresh,
      signOut,
      signedIn,
      clearRecovery: () => setRecovery(""),
    }),
    [status, me, error, errorCode, notice, noticeLink, recovery, refresh, signOut, signedIn],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const KEY = "pos.invite";
const INVITE_KEPT_MS = 2 * 3600_000;
interface PendingInvite {
  token: string;
  pin: string;
  at: number;
}

export function savePendingInvite(token: string, pin: string) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ token, pin, at: Date.now() }));
  } catch {}
}
export function readPendingInvite(): PendingInvite | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as PendingInvite | null;
    if (!v) return null;
    if (v.token && Date.now() - v.at <= INVITE_KEPT_MS) return v;
  } catch {}
  clearPendingInvite();
  return null;
}
export function clearPendingInvite() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
