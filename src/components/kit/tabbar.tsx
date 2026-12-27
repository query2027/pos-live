import { useRef, type CSSProperties } from "react";
import { NavLink, useLocation } from "react-router";
import { I, Icon, type IconName } from "../icons";
import { haptic, motionReduced } from "../../lib/ui/perf";
import { setNavIntent } from "../../lib/ui/motion";
import { useT } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { openQuickSearch } from "../QuickSearch";
import { Avatar } from "./avatar";
import { useMyPhoto } from "../../lib/people";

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
  const photo = useMyPhoto().url;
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
            <Avatar name={who} photo={photo} />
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
