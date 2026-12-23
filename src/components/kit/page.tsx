import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { I, Icon, type IconName } from "../icons";
import { avatarGradient, initials } from "../../lib/format";
import { haptic } from "../../lib/ui/perf";
import { arrival, setBackIntent, type Enter } from "../../lib/ui/motion";
import { trNode, useT } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { useApi } from "../../lib/api";
import { openQuickSearch } from "../QuickSearch";

const TAB_ROOTS = new Set(["/", "/rent", "/tenants", "/requests", "/more", "/history", "/profile", "/units", "/meters", "/expenses"]);
const scrollMemory = new Map<string, number>();
let mountedKey = "";

function parentPath(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  parts.pop();
  return parts.length ? `/${parts.join("/")}` : "/";
}

function useScrollMemory(historyKey: string, pathname: string, pop: boolean) {
  useLayoutEffect(() => {
    const tabKey = TAB_ROOTS.has(pathname) ? `tab:${pathname}` : "";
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
