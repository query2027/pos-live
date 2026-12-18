import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { NavLink, useLocation, useNavigate, useNavigationType } from "react-router";
import { I, Icon, type IconName } from "./icons";
import { avatarGradient, dateLabel, initials } from "../lib/format";
import { haptic, motionReduced } from "../lib/ui/perf";
import { play } from "../lib/ui/sound";
import { arrival, rubberBand, setBackIntent, setNavIntent, velocityTracker, type Enter } from "../lib/ui/motion";
import { springTo, springTransition } from "../lib/ui/spring";
import { tr, trNode, useLocale, useT } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { openQuickSearch } from "./QuickSearch";
import { useApi } from "../lib/api";

/** Tab roots keep their scroll position when you leave and come back, like iOS tabs. */
const TAB_ROOTS = new Set(["/", "/rent", "/tenants", "/requests", "/more", "/history", "/profile", "/units", "/meters", "/expenses"]);
const scrollMemory = new Map<string, number>();
let mountedKey = "";

/** Where Back goes when there is no in-app history (opened from a link or a fresh tab). */
export function parentPath(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? `/${parts.join("/")}` : "/";
}

/**
 * Scroll memory: a pushed screen starts at the top, Back returns to where you
 * were, and tab roots remember their own position. Restoring waits for content
 * that is still loading, and gives up as soon as the user scrolls themselves.
 */
function useScrollMemory(historyKey: string, pathname: string, pop: boolean) {
  useLayoutEffect(() => {
    const tabKey = TAB_ROOTS.has(pathname) ? `tab:${pathname}` : "";
    // Same history entry re-mounting (a screen swapping its layout) keeps its place too.
    const same = historyKey === mountedKey;
    mountedKey = historyKey;
    const target = (pop || same ? scrollMemory.get(historyKey) : undefined) ?? (tabKey ? scrollMemory.get(tabKey) : undefined) ?? 0;
    let settled = false;
    let observer: ResizeObserver | null = null;
    let timer = 0;
    const stop = () => {
      settled = true;
      observer?.disconnect();
      clearTimeout(timer);
      removeEventListener("wheel", stop);
      removeEventListener("touchstart", stop);
      removeEventListener("keydown", stop);
    };
    const attempt = () => {
      if (settled) return;
      const max = document.documentElement.scrollHeight - innerHeight;
      if (max >= target - 1) {
        window.scrollTo(0, target);
        stop();
      }
    };
    if (target <= 0) {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
      settled = true;
    } else {
      attempt();
      if (!settled) {
        addEventListener("wheel", stop, { passive: true });
        addEventListener("touchstart", stop, { passive: true });
        addEventListener("keydown", stop);
        if (typeof ResizeObserver === "function") {
          observer = new ResizeObserver(attempt);
          observer.observe(document.body);
        }
        // Content came back shorter than before (fewer rows): land as close as it allows rather than at the top.
        timer = window.setTimeout(() => {
          if (settled) return;
          const max = Math.max(0, document.documentElement.scrollHeight - innerHeight);
          const stillLoading = !!document.querySelector("#main-content .sk-block, #main-content .sk-list");
          if (max > 0 && !stillLoading) window.scrollTo(0, Math.min(target, max));
          stop();
        }, 1600);
      }
    }
    const save = () => {
      const y = Math.max(0, Math.round(window.scrollY));
      scrollMemory.set(historyKey, y);
      if (tabKey) scrollMemory.set(tabKey, y);
    };
    addEventListener("scroll", save, { passive: true });
    return () => {
      stop();
      removeEventListener("scroll", save);
    };
  }, [historyKey, pathname, pop]);
}

export function Page({
  title,
  eyebrow,
  back,
  left,
  right,
  children,
  tabs = true,
  push = false,
  hideLarge = false,
  search,
  wide = false,
  grouped = false,
}: {
  title: string;
  eyebrow?: ReactNode;
  back?: boolean | string;
  left?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  tabs?: boolean;
  push?: boolean;
  hideLarge?: boolean;
  search?: boolean;
  wide?: boolean;
  grouped?: boolean;
}) {
  const nav = useNavigate();
  const t = useT();
  const { status } = useAuth();
  const location = useLocation();
  const heading = t(title);
  const showSearch = !!search && status === "ready";
  const pop = useNavigationType() === "POP";
  const [enter] = useState<Enter>(() => arrival(push, pop));
  useScrollMemory(location.key, location.pathname, pop);
  useEffect(() => {
    document.title = `${heading} · pOS`;
  }, [heading]);
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className={`page ${push ? "push" : "fade"} ${tabs ? "" : "no-tabs"} ${hideLarge ? "hide-large" : ""} ${wide ? "wide" : "auto-cols"}${grouped ? " ios-grouped" : ""}`}
      data-enter={enter}
    >
      <header className="navbar">
        <div className="nav-left">
          {back && (
            <button
              className="circle-btn glass"
              data-back=""
              aria-label={t("Back")}
              onClick={() => {
                haptic("nav");
                setBackIntent();
                if (typeof back === "string") nav(back);
                // "default" is the entry the app was opened on: there is no in-app screen to go back to.
                else if (location.key !== "default") nav(-1);
                else nav(parentPath(location.pathname), { replace: true });
              }}
            >
              <I.back />
            </button>
          )}
          {left}
        </div>
        {!hideLarge && (
          <div className="nav-title" aria-hidden="true">
            {heading}
          </div>
        )}
        <div className="nav-right">
          {showSearch && <NavButton icon="search" label="Search" tour="search" onClick={() => openQuickSearch()} />}
          {right}
        </div>
      </header>
      {hideLarge && <h1 className="vh">{heading}</h1>}
      {!hideLarge && (
        <div className="large-title">
          {eyebrow && <div className="eyebrow">{trNode(eyebrow)}</div>}
          <h1 className="t-large" style={{ margin: 0 }}>
            {heading}
          </h1>
        </div>
      )}
      {children}
    </main>
  );
}

export function NavButton({ icon, label, onClick, accent, tour }: { icon: IconName; label: string; onClick: () => void; accent?: boolean; tour?: string }) {
  const t = useT();
  return (
    <button
      className={`circle-btn ${accent ? "accent" : "glass"}`}
      type="button"
      data-tour={tour}
      aria-label={t(label)}
      aria-keyshortcuts={accent ? "N" : undefined}
      title={t(label)}
      onClick={() => {
        haptic();
        onClick();
      }}
    >
      <Icon name={icon} />
    </button>
  );
}

export function AccountButton() {
  const t = useT();
  const nav = useNavigate();
  const { me } = useAuth();
  const who = me?.profile?.fullName || me?.user.email || t("You");
  return (
    <button
      type="button"
      className="nav-account"
      data-tour="settings"
      aria-label={t("Settings")}
      title={`${t("Settings")} · ${who}`}
      onClick={() => {
        haptic();
        nav("/settings");
      }}
    >
      <span className="avatar" aria-hidden="true" data-initials={initials(who)} style={{ background: avatarGradient(who) }} />
    </button>
  );
}

export interface Tab {
  to: string;
  label: string;
  icon: IconName;
  badge?: number;
  end?: boolean;
}
const SEARCH_KEY = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘K" : "Ctrl K";

export function TabBar({ tabs, onIntent }: { tabs: Tab[]; onIntent?: (to: string) => void }) {
  const tl = useT();
  const { pathname } = useLocation();
  const { me } = useAuth();
  const who = me?.profile?.fullName || me?.user.email || tl("You");
  const role = me?.profile?.role;
  const active = tabs.findIndex((t) => (t.end ? pathname === t.to : pathname === t.to || pathname.startsWith(`${t.to}/`)));
  const lens = useRef({ at: active, moves: 0, dir: 1 });
  if (lens.current.at !== active) {
    if (lens.current.at >= 0 && active >= 0) {
      lens.current.moves += 1;
      lens.current.dir = active > lens.current.at ? 1 : -1;
    }
    lens.current.at = active;
  }
  return (
    <>
      <nav className="tabbar glass" aria-label={tl("Main")} data-tour="tabbar" style={{ "--n": tabs.length, "--i": Math.max(0, active) } as CSSProperties}>
        <NavLink to="/" end className="tab-brand" aria-label={tl("pOS home")}>
          <img src="/icons/icon.svg" alt="" width={36} height={36} />
          <span className="wordmark">
            p<i>{tl("OS")}</i>
          </span>
        </NavLink>
        <div className="tab-list">
          <span
            className={`tab-lens ${active < 0 ? "off" : ""}`}
            data-move={lens.current.moves ? (lens.current.moves % 2 ? "a" : "b") : undefined}
            style={{ "--dir": lens.current.dir } as CSSProperties}
            aria-hidden="true"
          />
          {tabs.map((t, i) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className="tab"
              data-tour={`tab:${t.to}`}
              aria-keyshortcuts={i < 9 ? String(i + 1) : undefined}
              onClick={() => {
                haptic("nav");
                if (active >= 0 && i !== active) setNavIntent(i > active ? "tab-next" : "tab-prev");
                if (pathname === t.to && window.scrollY > 0)
                  window.scrollTo({
                    top: 0,
                    behavior: motionReduced() ? "auto" : "smooth",
                  });
              }}
              onPointerEnter={() => onIntent?.(t.to)}
              onTouchStart={() => onIntent?.(t.to)}
            >
              <Icon name={t.icon} />
              <span>{tl(t.label)}</span>
              {!!t.badge && (
                <span key={t.badge} className="badge" aria-hidden="true">
                  {t.badge > 9 ? "9+" : t.badge}
                </span>
              )}
              {!!t.badge && <span className="vh">{tl("{n} new", { n: t.badge })}</span>}
            </NavLink>
          ))}
        </div>
        <div className="tab-foot">
          <button
            type="button"
            className="tab-util"
            data-tour="search"
            onClick={() => openQuickSearch()}
            aria-keyshortcuts={SEARCH_KEY === "⌘K" ? "Meta+K" : "Control+K"}
          >
            <I.search />
            <span className="tab-util-label">{tl("Search")}</span>
            <kbd className="tab-kbd" aria-hidden="true">
              {SEARCH_KEY}
            </kbd>
          </button>
          <NavLink to="/settings" className="tab-me" data-tour="settings">
            <Avatar name={who} />
            <span className="tab-me-text">
              <b>{who}</b>
              {role && <span>{tl(role[0].toUpperCase() + role.slice(1))}</span>}
              <span className="vh">{tl("Settings")}</span>
            </span>
            <I.gear />
          </NavLink>
        </div>
      </nav>
      <button
        type="button"
        className="tab-orb glass"
        data-tour="search"
        aria-label={tl("Search")}
        title={tl("Search")}
        onClick={() => {
          haptic("nav");
          openQuickSearch();
        }}
      >
        <I.search />
      </button>
    </>
  );
}

export function Section({
  title,
  action,
  footer,
  children,
  style,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
}) {
  const l = useLocale();
  return (
    <section className={className ? `section ${className}` : "section"} style={style}>
      {(title || action) && (
        <div className="section-head">
          {title ? <h2>{trNode(title, l)}</h2> : <span />}
          {action}
        </div>
      )}
      {children}
      {footer && <div className="section-foot">{trNode(footer, l)}</div>}
    </section>
  );
}

export function Row({
  icon,
  iconBg,
  avatar,
  title,
  sub,
  value,
  end,
  chevron,
  onClick,
  to,
  danger,
  center,
  className = "",
}: {
  icon?: IconName;
  iconBg?: string;
  avatar?: string;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  end?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  to?: string;
  danger?: boolean;
  center?: boolean;
  className?: string;
}) {
  const nav = useNavigate();
  const l = useLocale();
  const inner = (
    <>
      {icon && (
        <span className="icon-sq" style={{ background: iconBg ?? "var(--accent)" }}>
          <Icon name={icon} />
        </span>
      )}
      {avatar !== undefined && <Avatar name={avatar} />}
      <span className="grow">
        <span className="title" style={{ display: "block" }}>
          {trNode(title, l)}
        </span>
        {sub && (
          <span className="sub" style={{ display: "block" }}>
            {trNode(sub, l)}
          </span>
        )}
      </span>
      {(value !== undefined || end || chevron) && (
        <span className="end">
          {value !== undefined && <span className="value">{value}</span>}
          {end}
          {chevron && <I.chevR className="chev" />}
        </span>
      )}
    </>
  );
  const cls = `row ${danger ? "danger" : ""} ${center ? "center" : ""} ${className}`;
  if (onClick || to) {
    return (
      <button type="button" className={cls} onClick={() => (to ? nav(to) : onClick?.())}>
        {inner}
      </button>
    );
  }
  return <div className={cls}>{inner}</div>;
}

export function Avatar({ name, size }: { name: string; size?: "lg" }) {
  return (
    <span className={`avatar ${size ?? ""}`} aria-hidden="true" style={{ background: avatarGradient(name) }}>
      {initials(name)}
    </span>
  );
}

const STATUS: Record<string, { label: string; cls: string; icon?: IconName }> = {
  paid: { label: "Paid", cls: "green", icon: "check" },
  due: { label: "Due", cls: "orange", icon: "calendar" },
  upcoming: { label: "Upcoming", cls: "gray" },
  partial: { label: "Partly paid", cls: "orange", icon: "rupee" },
  awaiting: { label: "To confirm", cls: "purple", icon: "clock" },
  overdue: { label: "Overdue", cls: "red solid", icon: "alert" },
  open: { label: "Open", cls: "orange" },
  in_progress: { label: "In progress", cls: "blue" },
  done: { label: "Done", cls: "green", icon: "check" },
  pending: { label: "Pending", cls: "purple", icon: "clock" },
  confirmed: { label: "Confirmed", cls: "green", icon: "check" },
  rejected: { label: "Rejected", cls: "red" },
};
export function StatusPill({ status, label, plain }: { status: string; label?: string; plain?: boolean }) {
  const s = STATUS[status] ?? { label: status, cls: "gray" };
  const t = useT();
  return (
    <span className={`pill ${s.cls}`}>
      {!plain && s.icon && <Icon name={s.icon} />}
      {t(label ?? s.label)}
    </span>
  );
}
export const PRIORITY_COLOR: Record<string, string> = {
  high: "var(--red)",
  medium: "var(--orange)",
  low: "var(--green)",
};
export const PRIORITY_TEXT: Record<string, string> = {
  high: "var(--red-text)",
  medium: "var(--orange-text)",
  low: "var(--green-text)",
};
const PRIORITY: Record<string, { short: string; long: string; cls: string }> = {
  high: { short: "Urgent", long: "Urgent", cls: "red" },
  medium: { short: "Medium", long: "Medium priority", cls: "orange" },
  low: { short: "Low", long: "Low priority", cls: "green" },
};
export function priorityLabel(priority: string, long = false): string {
  const p = PRIORITY[priority] ?? PRIORITY.medium;
  return tr(long ? p.long : p.short);
}
export function PriorityPill({ priority }: { priority: string }) {
  useT();
  return <span className={`pill ${(PRIORITY[priority] ?? PRIORITY.medium).cls}`}>{priorityLabel(priority)}</span>;
}

export function Skeleton({ rows = 3, avatar = true }: { rows?: number; avatar?: boolean }) {
  const t = useT();
  return (
    <div className="list sk-list" role="status" aria-busy="true" aria-label={t("Loading")}>
      {Array.from({ length: rows }, (_, i) => (
        <div className="sk-row" key={i} aria-hidden="true">
          {avatar && <div className="sk" style={{ width: 40, height: 40, borderRadius: 20, flex: "none" }} />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="sk sk-line" style={{ width: `${62 - ((i * 9) % 24)}%` }} />
            <div className="sk sk-line sm" style={{ width: `${36 + ((i * 7) % 20)}%` }} />
          </div>
          <div className="sk" style={{ height: 22, width: 60, borderRadius: 11, flex: "none" }} />
        </div>
      ))}
    </div>
  );
}
export function SkeletonPage({ variant = "home" }: { variant?: "home" | "list" | "detail" }) {
  if (variant === "list")
    return (
      <div className="section stack-12">
        <div className="sk sk-block" style={{ height: 36, borderRadius: 18 }} />
        <Skeleton rows={6} />
      </div>
    );
  if (variant === "detail")
    return (
      <div className="section stack-12">
        <div className="sk sk-block" style={{ height: 120 }} />
        <div className="sk sk-block" style={{ height: 50, borderRadius: 25 }} />
        <Skeleton rows={3} avatar={false} />
      </div>
    );
  return (
    <div className="section stack-12">
      <div className="sk sk-block" style={{ height: 96 }} />
      <div className="sk sk-block" style={{ height: 150 }} />
      <Skeleton rows={3} />
    </div>
  );
}

/** Placeholder for a screen whose code is still loading. Same frame as Page, so nothing jumps when it arrives. */
export function RouteFallback({ variant = "home" }: { variant?: "home" | "list" | "detail" }) {
  const online = useOnlineNow();
  const t = useT();
  return (
    <div className="page fade no-tabs route-fallback">
      <div className="large-title" aria-hidden="true">
        <div className="sk sk-title" />
      </div>
      {!online && (
        <div className="route-fallback-note">
          <StateNote tone="warn" icon="wifiOff">
            {t("You're offline. This screen opens by itself when you're back online.")}
          </StateNote>
        </div>
      )}
      <div aria-hidden="true">
        <SkeletonPage variant={variant} />
      </div>
    </div>
  );
}

export function Empty({ icon, title, text, action, tone }: { icon: IconName; title: string; text: string; action?: ReactNode; tone?: "error" | "offline" }) {
  const t = useT();
  return (
    <div className={`empty${tone ? ` is-${tone}` : ""}`} role={tone ? "status" : undefined}>
      <div className="em-ic" aria-hidden="true">
        <Icon name={icon} />
      </div>
      <h2>{t(title)}</h2>
      <p>{t(text)}</p>
      {action}
    </div>
  );
}

/** Short inline status line (success, warning or info) placed next to the content it is about. */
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

/**
 * Collapsible card for long or optional content (older items, rarely changed settings).
 * Closed by default so the screen leads with what matters; the summary says what is inside.
 */
export function Disclosure({
  title,
  summary,
  icon,
  tone,
  open,
  className = "",
  children,
}: {
  title: string;
  summary?: ReactNode;
  icon?: IconName;
  tone?: string;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <details className={`disclose disclose-row ${className}`} open={open}>
      <summary>
        {icon && (
          <span className="icon-sq" style={{ background: tone ?? "var(--accent)" }}>
            <Icon name={icon} />
          </span>
        )}
        <span className="grow">
          <span className="title">{t(title)}</span>
          {summary && <span className="sub">{summary}</span>}
        </span>
        <I.chevR className="chev" aria-hidden="true" />
      </summary>
      <div className="disclose-body">{children}</div>
    </details>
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
/** Live connection state; re-renders only when it flips. */
export function useOnlineNow(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Anything with a message and an optional HTTP-like status (ApiError, Error, or a plain object). */
export type ErrorLike = { message: string; status?: number };

/**
 * One vocabulary for failures, so every screen words and colours them the same way.
 * offline: the device has no connection. network: the request never got an answer.
 * permission: signed out or not allowed. validation: the input was refused.
 */
export type ErrorKind = "offline" | "network" | "permission" | "validation" | "notFound" | "server" | "unknown";

export function errorKind(error: ErrorLike | null | undefined, offline = typeof navigator !== "undefined" && navigator.onLine === false): ErrorKind {
  if (offline) return "offline";
  const s = error?.status;
  if (s === 0) return "network";
  if (s === 401 || s === 403) return "permission";
  if (s === 404 || s === 410) return "notFound";
  if (s === 400 || s === 409 || s === 413 || s === 422) return "validation";
  if (s === 408 || s === 429 || (s !== undefined && s >= 500)) return "server";
  return "unknown";
}

/** Readable text for a failed action, falling back to a sentence written for that action. */
export function errorText(e: unknown, fallback: string): string {
  if (e && typeof e === "object" && "message" in e && typeof (e as ErrorLike).message === "string") {
    const err = e as ErrorLike;
    const kind = errorKind(err);
    if (kind === "offline") return "You're offline. Your changes are still here; try again when you're back online.";
    if (kind === "network") return "Couldn't reach pOS. Check your connection and try again.";
    if (kind === "server") return "pOS is having trouble right now. Try again in a moment.";
    // Only server-written messages (they carry a status) are shown verbatim; raw JS errors are not.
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

/** Retries are pointless when the answer can't change without the user doing something else. */
const RETRYABLE: Record<ErrorKind, boolean> = {
  offline: true,
  network: true,
  server: true,
  unknown: true,
  notFound: true,
  permission: false,
  validation: false,
};

/**
 * A retry handler with a visible busy state that lasts long enough to read,
 * so a fast failure never looks like the button did nothing.
 */
export function useRetry(retry?: () => unknown) {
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

/** Runs `run` once when the connection comes back after being lost. */
function useReconnect(run: () => unknown, enabled: boolean) {
  const online = useOnlineNow();
  const wasOffline = useRef(!online);
  useEffect(() => {
    if (wasOffline.current && online && enabled) void run();
    wasOffline.current = !online;
  }, [online, run, enabled]);
  return online;
}

export function RetryButton({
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

/** Full-screen failure, for when there is nothing on screen to keep. Prefer InlineError otherwise. */
export function ErrorState({ error, retry }: { error: ErrorLike; retry?: () => unknown }) {
  const { busy, run } = useRetry(retry);
  const online = useReconnect(run, !!retry);
  const kind = errorKind(error, !online);
  const copy = errorCopy(error, kind);
  return (
    <Empty
      tone={kind === "offline" || kind === "network" ? "offline" : "error"}
      icon={copy.icon}
      title={copy.title}
      text={copy.text}
      action={retry && RETRYABLE[kind] && <RetryButton busy={busy} onClick={() => void run()} />}
    />
  );
}

/**
 * Contextual failure line, placed next to the content it is about. Existing content stays on
 * screen; this only explains what didn't load or save, offers a retry, and retries by itself
 * when the connection returns.
 */
export function InlineError({
  text,
  error,
  retry,
  className = "",
}: {
  /** What failed, in a few words ("Couldn't load your devices"). */
  text: string;
  error?: ErrorLike | null;
  retry?: () => unknown;
  className?: string;
}) {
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

/**
 * Wraps an async action so it can't run twice at once, keeps its own busy and error state,
 * and leaves the form untouched when it fails. Returns true when the action succeeded.
 */
export function useSubmit<A extends unknown[]>(action: (...args: A) => Promise<unknown>, failure = "Couldn't save that. Try again.") {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const latest = useRef(action);
  latest.current = action;
  const run = useCallback(
    async (...args: A): Promise<boolean> => {
      if (lock.current) return false;
      lock.current = true;
      setBusy(true);
      setError("");
      try {
        await latest.current(...args);
        return true;
      } catch (e) {
        setError(errorText(e, failure));
        return false;
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [failure],
  );
  return { busy, error, setError, run };
}

/** Asks the browser to confirm before a reload or tab close throws away unsaved edits. */
export function useUnsavedChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [dirty]);
}

type ToastAction = { label: string; run: () => void };
type ToastT = {
  id: number;
  text: string;
  icon: IconName;
  out?: boolean;
  action?: ToastAction;
};
type ToastFn = (text: string, icon?: IconName, action?: ToastAction) => void;
const ToastCtx = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastT | null>(null);
  const timer = useRef<number>(0);
  const hide = useCallback((id: number) => {
    setToast((t) => (t && t.id === id ? { ...t, out: true } : t));
    timer.current = window.setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), 260);
  }, []);
  const show = useCallback<ToastFn>(
    (text, icon = "checkCircle", action) => {
      clearTimeout(timer.current);
      const id = Date.now();
      setToast({ id, text, icon, action });
      timer.current = window.setTimeout(() => hide(id), action ? 5200 : 2400);
    },
    [hide],
  );
  const l = useLocale();
  const tdrag = useRef<{ y: number; dy: number } | null>(null);
  const ttrack = useRef(velocityTracker());
  const onToastDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest(".toast-action")) return;
    clearTimeout(timer.current);
    tdrag.current = { y: e.clientY, dy: 0 };
    ttrack.current.reset();
    ttrack.current.track(0);
    e.currentTarget.style.transition = "none";
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onToastMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = tdrag.current;
    if (!d) return;
    const raw = e.clientY - d.y;
    d.dy = raw <= 0 ? raw : rubberBand(raw, 18);
    ttrack.current.track(d.dy);
    e.currentTarget.style.translate = `0 ${d.dy.toFixed(1)}px`;
  };
  const onToastUp = (e: React.PointerEvent<HTMLDivElement>, id: number, hasAction: boolean) => {
    const d = tdrag.current;
    tdrag.current = null;
    if (!d) return;
    const el = e.currentTarget;
    const v = ttrack.current.velocity();
    const tapped = Math.abs(d.dy) < 4;
    const still = motionReduced();
    if (d.dy < -18 || v < -0.35 || (tapped && !hasAction)) {
      const to = Math.min(d.dy, 0) - 30;
      el.style.transition = still ? "none" : springTransition("translate", springTo(d.dy, to, Math.min(0, v), "snappy"));
      el.style.translate = `0 ${to}px`;
      hide(id);
    } else {
      el.style.transition = still ? "none" : springTransition("translate", springTo(d.dy, 0, v, "bouncy"));
      el.style.translate = "";
      timer.current = window.setTimeout(() => hide(id), hasAction ? 4000 : 1800);
    }
  };
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className={`toast-wrap ${toast?.action ? "has-action" : ""}`} role="status" aria-live="polite">
        {toast && (
          <div
            key={toast.id}
            className={`toast ${toast.out ? "out" : ""}`}
            onPointerDown={onToastDown}
            onPointerMove={onToastMove}
            onPointerUp={(e) => onToastUp(e, toast.id, !!toast.action)}
            onPointerCancel={(e) => onToastUp(e, toast.id, !!toast.action)}
          >
            <Icon
              name={toast.icon}
              className={toast.icon === "checkCircle" ? "toast-pop" : undefined}
              style={{ color: toast.icon === "alert" ? "var(--toast-alert)" : "var(--toast-ok)" }}
            />
            <span className="toast-text">{trNode(toast.text, l)}</span>
            {toast.action && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  haptic();
                  toast.action?.run();
                  clearTimeout(timer.current);
                  hide(toast.id);
                }}
              >
                {trNode(toast.action.label, l)}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastCtx.Provider>
  );
}

const WIDE_QUERY = "(min-width: 1024px) and (min-height: 500px)";

function useWideScreen(): boolean {
  const [wide, setWide] = useState(() => typeof matchMedia === "function" && matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia(WIDE_QUERY);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return wide;
}

export function Sheet({
  open,
  onClose,
  title,
  children,
  onDone,
  doneLabel = "Done",
  doneDisabled,
  busy,
  dock = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  onDone?: () => void;
  doneLabel?: string;
  doneDisabled?: boolean;
  busy?: boolean;
  dock?: boolean;
}) {
  const wideScreen = useWideScreen();
  const docked = dock && wideScreen;
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const tracker = useRef(velocityTracker());
  const closingRef = useRef(false);
  const dragApi = useRef({
    start: (_y: number) => {},
    move: (_y: number) => {},
    end: () => {},
  });
  const dockedRef = useRef(docked);
  dockedRef.current = docked;
  const tl = useT();

  useEffect(() => {
    if (open) {
      if (!mounted && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
      if (!mounted) play("open");
      setMounted(true);
      setClosing(false);
    } else if (mounted) {
      play("close");
      setClosing(true);
      const t = setTimeout(() => {
        setMounted(false);
        setClosing(false);
      }, 270);
      return () => clearTimeout(t);
    }
  }, [open]);

  useLayoutEffect(() => {
    const panel = sheet.current;
    if (!mounted || !panel) return;
    const previous = opener.current;
    if (!panel.contains(document.activeElement)) panel.focus();
    const onKey = (e: KeyboardEvent) => {
      const roots = document.querySelectorAll(".sheet-root");
      if (roots[roots.length - 1] !== panel.parentElement || e.defaultPrevented) return;
      if (dockedRef.current && !panel.contains(document.activeElement)) return;
      if (dockedRef.current && e.key === "Tab") return;
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === "Tab") {
        const items = [...panel.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex]")].filter(
          (item) =>
            item.tabIndex >= 0 &&
            !item.matches(":disabled") &&
            !item.closest("[inert]") &&
            item.getClientRects().length > 0 &&
            getComputedStyle(item).visibility === "visible",
        );
        const first = items[0];
        const last = items.at(-1);
        const active = document.activeElement;
        if (!first || !panel.contains(active) || active === panel || active === (e.shiftKey ? first : last)) {
          e.preventDefault();
          ((e.shiftKey ? last : first) ?? panel).focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const active = document.activeElement;
      if ((active === document.body || panel.contains(active)) && previous?.isConnected) previous.focus();
    };
  }, [mounted]);

  dragApi.current = {
    start(y: number) {
      const el = sheet.current;
      if (!el || closingRef.current) return;
      drag.current = { y, t: performance.now(), dy: 0 };
      tracker.current.reset();
      tracker.current.track(0);
      el.style.animation = "none";
      el.style.transition = "none";
      el.parentElement?.setAttribute("data-drag", "");
    },
    move(y: number) {
      const el = sheet.current;
      const d = drag.current;
      if (!d || !el) return;
      const raw = y - d.y;
      tracker.current.track(raw);
      d.dy = raw >= 0 ? raw : rubberBand(raw, 56);
      el.style.transform = `translate3d(0, ${d.dy.toFixed(1)}px, 0)`;
      el.parentElement?.style.setProperty("--sheet-p", Math.min(1, Math.max(0, d.dy) / Math.max(1, el.offsetHeight)).toFixed(3));
    },
    end() {
      const el = sheet.current;
      const d = drag.current;
      drag.current = null;
      if (!d || !el) return;
      const root = el.parentElement;
      const v = tracker.current.velocity();
      const h = el.offsetHeight;
      const projected = d.dy + Math.max(0, v) * 200;
      const dismiss = d.dy > 8 && v > -0.1 && (projected > h * 0.5 || v > 0.9 || d.dy > 160);
      const still = motionReduced();
      if (dismiss) {
        const s = springTo(d.dy, h * 1.05, Math.max(0, v), "snappy");
        const ms = still ? 0 : Math.min(320, s.duration);
        root?.setAttribute("data-drag", "release");
        root?.style.setProperty("--release-ms", `${ms}ms`);
        root?.style.setProperty("--sheet-p", "1");
        el.style.transition = still ? "none" : springTransition("transform", s);
        el.style.transform = "translate3d(0, 105%, 0)";
        closingRef.current = true;
        setTimeout(() => closeRef.current(), Math.max(0, ms - 30));
      } else {
        const s = springTo(d.dy, 0, v, "bouncy");
        const ms = still ? 0 : s.duration;
        root?.setAttribute("data-drag", "release");
        root?.style.setProperty("--release-ms", `${Math.min(ms, 420)}ms`);
        root?.style.setProperty("--sheet-p", "0");
        el.style.transition = still ? "none" : springTransition("transform", s);
        el.style.transform = "";
        setTimeout(() => {
          if (drag.current || closingRef.current) return;
          root?.removeAttribute("data-drag");
        }, ms);
      }
    },
  };

  useLayoutEffect(() => {
    const el = sheet.current;
    if (!el || closing === closingRef.current) return;
    closingRef.current = false;
    el.style.animation = "";
    el.style.transition = "";
    el.style.transform = "";
    el.parentElement?.removeAttribute("data-drag");
  }, [closing]);

  useEffect(() => {
    closingRef.current = false;
    const body = sheet.current?.querySelector<HTMLElement>(".sheet-body");
    if (!mounted || docked || !body) return;
    let y0 = 0,
      x0 = 0,
      mode: "idle" | "scroll" | "drag" = "idle";
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      y0 = e.touches[0].clientY;
      x0 = e.touches[0].clientX;
      mode = "idle";
    };
    const onMove = (e: TouchEvent) => {
      const y = e.touches[0].clientY;
      if (mode === "idle") {
        const dy = y - y0;
        const dx = e.touches[0].clientX - x0;
        if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;
        const target = e.target as Element | null;
        if (dy > 0 && Math.abs(dy) > Math.abs(dx) && body.scrollTop <= 0 && !target?.closest("input[type='range'], textarea, .qr, canvas, [data-no-swipe]")) {
          mode = "drag";
          dragApi.current.start(y0 + 6);
        } else {
          mode = "scroll";
          return;
        }
      }
      if (mode !== "drag") return;
      if (e.cancelable) e.preventDefault();
      dragApi.current.move(y);
    };
    const onEnd = () => {
      if (mode === "drag") dragApi.current.end();
      mode = "idle";
    };
    body.addEventListener("touchstart", onStart, { passive: true });
    body.addEventListener("touchmove", onMove, { passive: false });
    body.addEventListener("touchend", onEnd, { passive: true });
    body.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      body.removeEventListener("touchstart", onStart);
      body.removeEventListener("touchmove", onMove);
      body.removeEventListener("touchend", onEnd);
      body.removeEventListener("touchcancel", onEnd);
    };
  }, [mounted, docked]);

  if (!mounted) return null;

  const onDown = (e: React.PointerEvent) => {
    if (docked || (e.target as HTMLElement).closest("button")) return;
    dragApi.current.start(e.clientY);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => dragApi.current.move(e.clientY);
  const onUp = () => dragApi.current.end();

  return createPortal(
    <div
      className={`sheet-root ${closing ? "closing" : ""} ${docked ? "docked" : ""}`}
      role="dialog"
      aria-modal={docked ? "false" : "true"}
      aria-label={tl(title)}
    >
      {!docked && <div className="scrim" onClick={onClose} />}
      <div ref={sheet} tabIndex={-1} className={`sheet ${closing ? "closing" : ""}`}>
        <div className="sheet-head" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          <button className="circle-btn plain" aria-label={tl("Close")} onClick={onClose}>
            <I.x />
          </button>
          <h3>{tl(title)}</h3>
          {onDone ? (
            <button
              className="circle-btn accent"
              aria-label={tl(doneLabel)}
              disabled={doneDisabled || busy}
              style={{ opacity: doneDisabled ? 0.35 : 1 }}
              onClick={() => {
                haptic();
                onDone();
              }}
            >
              {busy ? <Spinner /> : <I.check />}
            </button>
          ) : (
            <span />
          )}
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function Spinner({ size = 20 }: { size?: number }) {
  const t = useT();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={t("Working")} style={{ animation: "spin 0.8s linear infinite" }}>
      <style>{"@keyframes spin{to{transform:rotate(360deg)}}"}</style>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const counted = new Set<string>();
export function CountUp({ value, format, id, duration = 900 }: { value: number; format: (n: number) => string; id: string; duration?: number }) {
  const [shown, setShown] = useState(() => (counted.has(id) || motionReduced() ? value : 0));
  const from = useRef(shown);
  useEffect(() => {
    counted.add(id);
    const start = from.current;
    if (start === value || motionReduced()) {
      from.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      const n = Math.round(start + (value - start) * eased);
      from.current = n;
      setShown(n);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, id, duration]);
  return (
    <span className="count-up">
      <span aria-hidden="true">{format(shown)}</span>
      <span className="vh">{format(value)}</span>
    </span>
  );
}

export function Field({
  label,
  value,
  onChange,
  type = "text",
  placeholder,
  stack,
  inputMode,
  prefix,
  big,
  autoFocus,
  maxLength,
  autoComplete,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  placeholder?: string;
  stack?: boolean;
  inputMode?: "numeric" | "tel" | "email" | "text" | "decimal";
  prefix?: string;
  big?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  autoComplete?: string;
}) {
  const id = useRef(`f${Math.random().toString(36).slice(2, 8)}`).current;
  const t = useT();
  placeholder = placeholder && t(placeholder);
  return (
    <div className={`field ${stack || big ? "stack" : ""} ${big ? "big" : ""}`}>
      <label htmlFor={id}>{t(label)}</label>
      <div className="hstack" style={{ flex: 1, gap: 4 }}>
        {prefix && <span className="prefix">{prefix}</span>}
        {type === "textarea" ? (
          <textarea id={id} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} maxLength={maxLength} />
        ) : type === "date" ? (
          <span className={`date-pill${value ? "" : " empty"}`}>
            <span className="date-pill-text" aria-hidden="true">
              {value ? dateLabel(value, true) : t("Choose a date")}
            </span>
            <input
              id={id}
              type="date"
              value={value}
              autoFocus={autoFocus}
              onChange={(e) => onChange(e.target.value)}
              onClick={(e) => {
                if (!matchMedia("(pointer: fine)").matches) return;
                try {
                  e.currentTarget.showPicker?.();
                } catch {}
              }}
            />
          </span>
        ) : (
          <input
            id={id}
            type={type}
            value={value}
            placeholder={placeholder}
            inputMode={inputMode}
            autoFocus={autoFocus}
            maxLength={maxLength}
            autoComplete={autoComplete}
            enterKeyHint="next"
            onChange={(e) => onChange(e.target.value)}
          />
        )}
      </div>
    </div>
  );
}

export function SelectField<T extends string | number>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  const id = useRef(`s${Math.random().toString(36).slice(2, 8)}`).current;
  const t = useT();
  return (
    <div className="field">
      <label htmlFor={id}>{t(label)}</label>
      <select
        id={id}
        value={String(value)}
        onChange={(e) => {
          const o = options.find((x) => String(x.value) === e.target.value);
          if (o) onChange(o.value);
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {t(o.label)}
          </option>
        ))}
      </select>
    </div>
  );
}

export function MenuPicker<T extends string | number>({
  label,
  value,
  onChange,
  options,
  active = false,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  active?: boolean;
}) {
  const t = useT();
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <label className={`menu-picker${active ? " active" : ""}`}>
      <span className="menu-picker-value">{current?.label ?? ""}</span>
      <I.chevUD className="menu-picker-chev" />
      <select
        aria-label={t(label)}
        value={String(value)}
        onChange={(e) => {
          const o = options.find((x) => String(x.value) === e.target.value);
          if (o) {
            haptic("tap");
            onChange(o.value);
          }
        }}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Toggle({
  label,
  sub,
  checked,
  onChange,
  disabled = false,
  reason,
}: {
  label: string;
  sub?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  reason?: string;
}) {
  const t = useT();
  const id = useId();
  const note = disabled && reason ? reason : sub;
  return (
    <label className={`row toggle-row${disabled ? " is-disabled" : ""}${checked ? " is-on" : ""}`}>
      <span className="grow">
        <span className="title" style={{ display: "block" }}>
          {t(label)}
        </span>
        {note && (
          <span id={`${id}-note`} className="sub" style={{ display: "block", whiteSpace: "normal" }}>
            {disabled && reason && <I.lock className="toggle-lock" aria-hidden="true" />}
            {t(note)}
          </span>
        )}
      </span>
      <span className="switch-state" aria-hidden="true">
        {t(checked ? "On" : "Off")}
      </span>
      <span className="switch">
        <input
          type="checkbox"
          role="switch"
          aria-label={t(label)}
          aria-describedby={note ? `${id}-note` : undefined}
          checked={checked}
          disabled={disabled}
          onChange={(e) => {
            haptic(e.target.checked ? "toggleOn" : "toggleOff");
            onChange(e.target.checked);
          }}
        />
        <span />
      </span>
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  const i = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const t = useT();
  return (
    <div className="seg" role="group" aria-label={t(label)} style={{ "--n": options.length, "--i": i } as CSSProperties}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => {
            if (o.value !== value) haptic("nav");
            onChange(o.value);
          }}
        >
          {t(o.label)}
        </button>
      ))}
    </div>
  );
}

export function FormError({ text }: { text: string }) {
  const t = useT();
  return text ? (
    <div className="form-error" role="alert">
      {t(text)}
    </div>
  ) : null;
}

export function QR({ text, label, size = 220, caption }: { text: string; label: string; size?: number; caption?: ReactNode }) {
  const [qr, setQr] = useState<{ svg: string; count: number } | null>(null);
  useEffect(() => {
    let alive = true;
    buildQr(text).then((q) => {
      if (alive) setQr(q);
    });
    return () => {
      alive = false;
    };
  }, [text]);
  const px = qr ? snapQrSize(qr.count, size) : size;
  return (
    <figure className="qr" role="img" aria-label={label}>
      {qr ? (
        <div className="qr-code" style={{ width: px }} dangerouslySetInnerHTML={{ __html: qr.svg }} />
      ) : (
        <div className="qr-code sk" style={{ width: size }} />
      )}
      {caption ? <figcaption className="qr-caption">{caption}</figcaption> : null}
    </figure>
  );
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function Lightbox({ src, onClose }: { src: string | null; onClose: () => void }) {
  const t = useT();
  const root = useRef<HTMLDivElement>(null);
  const view = useRef({ s: 1, x: 0, y: 0 });
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const g = useRef({
    dist: 0,
    s0: 1,
    x0: 0,
    y0: 0,
    mx: 0,
    my: 0,
    moved: false,
    lastTap: 0,
    downY: 0,
    downX: 0,
  });
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!src) return;
    view.current = { s: 1, x: 0, y: 0 };
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
      } else if (e.key === "Tab") {
        e.preventDefault();
        root.current?.querySelector<HTMLElement>("button")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, [src]);

  if (!src) return null;

  const paint = (active: boolean, drag = 0) => {
    const el = root.current;
    if (!el) return;
    const v = view.current;
    el.style.setProperty("--ls", v.s.toFixed(3));
    el.style.setProperty("--lx", `${v.x.toFixed(1)}px`);
    el.style.setProperty("--ly", `${(v.y + drag).toFixed(1)}px`);
    el.style.setProperty("--ldrag", Math.min(1, Math.abs(drag) / 300).toFixed(3));
    el.toggleAttribute("data-active", active);
    el.toggleAttribute("data-zoomed", v.s > 1.01);
    el.toggleAttribute("data-closing-drag", drag !== 0);
  };
  const clamp = () => {
    const v = view.current;
    if (v.s <= 1) {
      v.s = 1;
      v.x = 0;
      v.y = 0;
      return;
    }
    const mx = (window.innerWidth * (v.s - 1)) / 2;
    const my = (window.innerHeight * (v.s - 1)) / 2;
    v.x = Math.max(-mx, Math.min(mx, v.x));
    v.y = Math.max(-my, Math.min(my, v.y));
  };
  const zoomAt = (s: number, cx: number, cy: number) => {
    const v = view.current;
    const next = Math.max(1, Math.min(5, s));
    const ox = cx - window.innerWidth / 2;
    const oy = cy - window.innerHeight / 2;
    v.x = ox - ((ox - v.x) * next) / v.s;
    v.y = oy - ((oy - v.y) * next) / v.s;
    v.s = next;
    clamp();
  };

  const onDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const st = g.current;
    const v = view.current;
    st.moved = false;
    st.s0 = v.s;
    st.x0 = v.x;
    st.y0 = v.y;
    st.downX = e.clientX;
    st.downY = e.clientY;
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      st.dist = Math.hypot(a.x - b.x, a.y - b.y);
      st.mx = (a.x + b.x) / 2;
      st.my = (a.y + b.y) / 2;
    }
  };
  const onMove = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const st = g.current;
    const v = view.current;
    if (Math.hypot(e.clientX - st.downX, e.clientY - st.downY) > 8) st.moved = true;
    if (pts.current.size === 2) {
      const [a, b] = [...pts.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (st.dist > 0) {
        v.s = st.s0;
        v.x = st.x0;
        v.y = st.y0;
        zoomAt((st.s0 * d) / st.dist, st.mx, st.my);
        v.x += (a.x + b.x) / 2 - st.mx;
        v.y += (a.y + b.y) / 2 - st.my;
        clamp();
      }
      paint(true);
    } else if (pts.current.size === 1) {
      if (v.s > 1) {
        v.x = st.x0 + (e.clientX - st.downX);
        v.y = st.y0 + (e.clientY - st.downY);
        clamp();
        paint(true);
      } else {
        paint(true, e.clientY - st.downY);
      }
    }
  };
  const onUp = (e: React.PointerEvent) => {
    if (!pts.current.has(e.pointerId)) return;
    pts.current.delete(e.pointerId);
    const st = g.current;
    const v = view.current;
    if (pts.current.size === 1) {
      const [p] = [...pts.current.values()];
      st.downX = p.x;
      st.downY = p.y;
      st.x0 = v.x;
      st.y0 = v.y;
      st.dist = 0;
      return;
    }
    if (pts.current.size) return;
    const dy = e.clientY - st.downY;
    if (v.s <= 1 && st.moved && Math.abs(dy) > 110) {
      haptic("nav");
      onClose();
      return;
    }
    if (!st.moved) {
      const now = performance.now();
      if (now - st.lastTap < 300) {
        st.lastTap = 0;
        if (v.s > 1.01) view.current = { s: 1, x: 0, y: 0 };
        else zoomAt(2.5, e.clientX, e.clientY);
        haptic("nav");
        paint(false);
        return;
      }
      st.lastTap = now;
      if (v.s <= 1.01)
        setTimeout(() => {
          if (g.current.lastTap === now && view.current.s <= 1.01) closeRef.current();
        }, 300);
    }
    clamp();
    paint(false);
  };
  const onWheel = (e: React.WheelEvent) => {
    zoomAt(view.current.s * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY);
    paint(false);
  };

  return createPortal(
    <div
      ref={root}
      className="lightbox zoomable"
      role="dialog"
      aria-modal="true"
      aria-label={t("Photo")}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onWheel={onWheel}
    >
      <img src={src} alt="" draggable={false} />
      <button
        className="circle-btn glass"
        style={{
          position: "absolute",
          top: "calc(var(--safe-t) + 12px)",
          right: 16,
          color: "var(--on-tint)",
        }}
        aria-label={t("Close")}
        onClick={onClose}
      >
        <I.x />
      </button>
      <span className="lightbox-hint">{t("Pinch or double-tap to zoom · swipe down to close")}</span>
    </div>,
    document.body,
  );
}

const QR_QUIET = 4;

interface QrMatrix {
  count: number;
  svg: string;
}

async function buildQr(text: string, level: "L" | "M" | "Q" | "H" = "M"): Promise<QrMatrix> {
  const { default: qrcode } = await import("qrcode-generator");
  const q = qrcode(0, level);
  q.addData(text, "Byte");
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!q.isDark(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && q.isDark(r, c)) c++;
      const len = c - start;
      d += `M${start} ${r}h${len}v1h-${len}z`;
    }
  }
  const side = n + QR_QUIET * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-${QR_QUIET} -${QR_QUIET} ${side} ${side}" shape-rendering="crispEdges" aria-hidden="true"><rect x="-${QR_QUIET}" y="-${QR_QUIET}" width="${side}" height="${side}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
  return { count: n, svg };
}

function snapQrSize(count: number, target: number, dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1): number {
  const side = count + QR_QUIET * 2;
  const perModule = Math.floor((target * dpr) / side);
  if (perModule < 2) return target;
  const snapped = (perModule * side) / dpr;
  return snapped >= target * 0.8 ? snapped : target;
}

export function ProofChip({ url, compact = false }: { url: string | null | undefined; compact?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!url) return null;
  return (
    <>
      <button
        type="button"
        className={`proof-chip${compact ? " icon-only" : ""}`}
        aria-label={t("View payment screenshot")}
        onClick={(e) => {
          e.stopPropagation();
          haptic("tap");
          setOpen(true);
        }}
      >
        <img src={url} alt="" loading="lazy" decoding="async" />
        {!compact && t("Proof")}
      </button>
      <Lightbox src={open ? url : null} onClose={() => setOpen(false)} />
    </>
  );
}

export const UNREAD_KEY = "/api/notifications/unread";

export function Bell() {
  const nav = useNavigate();
  const t = useT();
  const { data } = useApi<{ count: number }>(UNREAD_KEY);
  const n = data?.count ?? 0;
  return (
    <button
      className="circle-btn glass"
      data-tour="inbox"
      style={{ position: "relative" }}
      aria-label={n ? t("Notifications, {n} unread", { n }) : t("Notifications")}
      onClick={() => {
        haptic();
        nav("/notifications");
      }}
    >
      <I.bell />
      {n > 0 && <span className="bell-badge">{n > 9 ? "9+" : n}</span>}
    </button>
  );
}

export function AiScanCard({ role }: { role: "owner" | "tenant" | "staff" }) {
  const t = useT();
  const nav = useNavigate();
  const copy =
    role === "owner"
      ? {
          to: "/scan",
          title: "Scan a payment screenshot",
          sub: "AI reads the amount, date, sender and UTR, finds the tenant and sends the receipt on WhatsApp",
        }
      : role === "tenant"
        ? {
            to: "/scan",
            title: "Paid already? Add the screenshot",
            sub: "AI reads the amount and UTR from your UPI or bank screenshot and tells your owner",
          }
        : {
            to: "/expenses?new=1",
            title: "Scan the bill with AI",
            sub: "Take or choose a photo of the bill. AI fills in the amount, date, category and note.",
          };
  return (
    <button
      type="button"
      className="ai-scan-card"
      onClick={() => {
        haptic();
        nav(copy.to);
      }}
    >
      <span className="ai-scan-ic" aria-hidden="true">
        <I.sparkle />
      </span>
      <span className="grow">
        <b>{t(copy.title)}</b>
        <small>{t(copy.sub)}</small>
      </span>
      <span className="ai-scan-go" aria-hidden="true">
        <I.chevR />
      </span>
    </button>
  );
}
