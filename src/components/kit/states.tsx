import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { I, Icon, type IconName } from "../icons";
import { haptic } from "../../lib/ui/perf";
import { useT } from "../../lib/i18n";
import { Spinner } from "./feedback";

export type EmptyArt =
  | "setup"
  | "properties"
  | "tenants"
  | "rent"
  | "requests"
  | "caught-up"
  | "invites"
  | "waiting"
  | "search"
  | "expenses"
  | "recurring"
  | "reports"
  | "meters"
  | "qr-codes"
  | "receipts"
  | "calendar"
  | "quiet"
  | "history"
  | "lease"
  | "synced"
  | "link"
  | "upi-pay"
  | "paid"
  | "whatsapp"
  | "call"
  | "offline"
  | "error"
  | "locked"
  | "statement"
  | "full-house"
  | "role-owner"
  | "role-tenant"
  | "role-staff"
  | "trust"
  | "languages"
  | "install"
  | "update"
  | "downloading"
  | "updated"
  | "whats-new"
  | "info"
  | "tip"
  | "warning"
  | "celebrate"
  | "reminder"
  | "backup"
  | "scan"
  | "deposit"
  | "move-out";

export const artSrc = (art: EmptyArt) => `/img/art/${art}.webp`;

export function Empty({
  icon,
  art,
  title,
  text,
  action,
  tone,
}: {
  icon: IconName;
  art?: EmptyArt;
  title: string;
  text: string;
  action?: ReactNode;
  tone?: "error" | "offline";
}) {
  const t = useT();
  return (
    <div className={`empty${tone ? ` is-${tone}` : ""}${art ? " has-art" : ""}`} role={tone ? "status" : undefined}>
      {art ? (
        <img className="em-art" src={artSrc(art)} alt="" aria-hidden="true" width={240} height={180} decoding="async" draggable={false} />
      ) : (
        <div className="em-ic" aria-hidden="true">
          <Icon name={icon} />
        </div>
      )}
      <h2>{t(title)}</h2>
      <p>{t(text)}</p>
      {action}
    </div>
  );
}

export function StateNote({ tone, icon, children, action }: { tone?: "ok" | "warn"; icon?: IconName; children: ReactNode; action?: ReactNode }) {
  const name: IconName = icon ?? (tone === "ok" ? "checkCircle" : tone === "warn" ? "alert" : "info");
  return (
    <div className={`state-note${tone ? ` ${tone}` : ""}`} role="status">
      <Icon name={name} aria-hidden="true" />
      <span className="grow">{children}</span>
      {action}
    </div>
  );
}

function subscribeOnline(cb: () => void) {
  addEventListener("online", cb);
  addEventListener("offline", cb);
  return () => {
    removeEventListener("online", cb);
    removeEventListener("offline", cb);
  };
}
export function useOnlineNow(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type ErrorLike = { message: string; status?: number };

export type ErrorKind = "offline" | "network" | "permission" | "validation" | "notFound" | "server" | "unknown";

function errorKind(error: ErrorLike | null | undefined, offline = typeof navigator !== "undefined" && navigator.onLine === false): ErrorKind {
  if (offline) return "offline";
  const s = error?.status;
  if (s === 0) return "network";
  if (s === 401 || s === 403) return "permission";
  if (s === 404 || s === 410) return "notFound";
  if (s === 400 || s === 409 || s === 413 || s === 422) return "validation";
  if (s === 408 || s === 429 || (s !== undefined && s >= 500)) return "server";
  return "unknown";
}

export function errorText(e: unknown, fallback: string): string {
  if (e && typeof e === "object" && "message" in e && typeof (e as ErrorLike).message === "string") {
    const err = e as ErrorLike;
    const kind = errorKind(err);
    if (kind === "offline") return "You're offline. Your changes are still here; try again when you're back online.";
    if (kind === "network") return "Couldn't reach pOS. Check your connection and try again.";
    if (kind === "server" && err.status !== 429) return "pOS is having trouble right now. Try again in a moment.";
    if (err.status !== undefined && err.message) return err.message;
  }
  return fallback;
}

const ERROR_ICON: Record<ErrorKind, IconName> = {
  offline: "wifiOff",
  network: "wifiOff",
  permission: "lock",
  validation: "alert",
  notFound: "search",
  server: "alert",
  unknown: "alert",
};

function errorCopy(error: ErrorLike, kind: ErrorKind): { icon: IconName; title: string; text: string; short: string } {
  const icon = ERROR_ICON[kind];
  switch (kind) {
    case "offline":
      return {
        icon,
        title: "You're offline",
        text: "pOS needs a connection to show the latest rent and requests. This screen reloads by itself when you're back online.",
        short: "This reloads by itself when you're back online.",
      };
    case "network":
      return {
        icon,
        title: "Couldn't reach pOS",
        text: "The connection dropped before pOS answered. Check your network and try again.",
        short: "Check your connection and try again.",
      };
    case "permission":
      return {
        icon,
        title: "No access",
        text: error.message || "Your account can't open this. Ask the workspace owner if you need it.",
        short: error.message || "Your account can't open this.",
      };
    case "notFound":
      return { icon, title: "Not found", text: error.message || "This may have been removed or moved.", short: error.message || "It may have been removed." };
    case "validation":
      return {
        icon,
        title: "Check the details",
        text: error.message || "Something in the form needs a fix.",
        short: error.message || "Something needs a fix.",
      };
    case "server":
      return {
        icon,
        title: "pOS is having trouble",
        text: "Something went wrong on our side. Your data is safe. Try again in a moment.",
        short: "Your data is safe. Try again in a moment.",
      };
    default:
      return { icon, title: "Couldn't load this", text: error.message || "Something went wrong. Try again.", short: error.message || "Try again." };
  }
}

const RETRYABLE: Record<ErrorKind, boolean> = {
  offline: true,
  network: true,
  server: true,
  unknown: true,
  notFound: true,
  permission: false,
  validation: false,
};

function useRetry(retry?: () => unknown) {
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const run = useCallback(async () => {
    if (!retry || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    haptic("tap");
    try {
      await Promise.all([Promise.resolve(retry()).catch(() => undefined), wait(450)]);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [retry]);
  return { busy, run };
}

function useReconnect(run: () => unknown, enabled: boolean) {
  const online = useOnlineNow();
  const wasOffline = useRef(!online);
  useEffect(() => {
    if (wasOffline.current && online && enabled) void run();
    wasOffline.current = !online;
  }, [online, run, enabled]);
  return online;
}

function RetryButton({
  busy,
  onClick,
  label = "Try again",
  className = "btn tinted md auto",
}: {
  busy: boolean;
  onClick: () => void;
  label?: string;
  className?: string;
}) {
  const t = useT();
  return (
    <button type="button" className={className} onClick={onClick} disabled={busy} aria-busy={busy || undefined}>
      {busy ? <Spinner size={18} /> : <I.refresh />}
      {t(busy ? "Trying again…" : label)}
    </button>
  );
}

export function ErrorState({ error, retry }: { error: ErrorLike; retry?: () => unknown }) {
  const { busy, run } = useRetry(retry);
  const online = useReconnect(run, !!retry);
  const kind = errorKind(error, !online);
  const copy = errorCopy(error, kind);
  return (
    <Empty
      tone={kind === "offline" || kind === "network" ? "offline" : "error"}
      art={kind === "offline" || kind === "network" ? "offline" : "error"}
      icon={copy.icon}
      title={copy.title}
      text={copy.text}
      action={retry && RETRYABLE[kind] && <RetryButton busy={busy} onClick={() => void run()} />}
    />
  );
}

export function InlineError({ text, error, retry, className = "" }: { text: string; error?: ErrorLike | null; retry?: () => unknown; className?: string }) {
  const t = useT();
  const { busy, run } = useRetry(retry);
  const online = useReconnect(run, !!retry);
  const kind = errorKind(error ?? { message: "" }, !online);
  const copy = errorCopy(error ?? { message: "" }, kind);
  const detail = kind === "unknown" && !error?.message ? "" : copy.short;
  return (
    <div className={`inline-state is-${kind} ${className}`} role="status" aria-live="polite" aria-busy={busy || undefined}>
      <span className="inline-state-ic" aria-hidden="true">
        <Icon name={copy.icon} />
      </span>
      <span className="grow">
        <span className="inline-state-title">{t(kind === "offline" ? "You're offline" : text)}</span>
        {detail && <span className="inline-state-text">{t(detail)}</span>}
      </span>
      {retry && RETRYABLE[kind] && <RetryButton busy={busy} onClick={() => void run()} label="Retry" className="btn gray sm" />}
    </div>
  );
}
