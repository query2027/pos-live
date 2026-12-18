import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons";
import { haptic } from "../lib/ui/perf";
import { useT } from "../lib/i18n";

export interface MenuItem {
  key: string;
  label: string;
  icon: IconName;
  href?: string;
  external?: boolean;
  run?: () => void;
  destructive?: boolean;
  disabled?: boolean;
}

const MENU_W = 250;
const EDGE = 12;

export function PullDownMenu({ label, items, className, children }: { label: string; items: MenuItem[]; className?: string; children: ReactNode }) {
  const t = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; origin: string; up: boolean } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const height = Math.min(items.length * 48 + 12, vh - 2 * EDGE);
    const up = r.bottom + 8 + height > vh - EDGE && r.top - 8 - height > EDGE;
    const left = Math.max(EDGE, Math.min(r.right - MENU_W, vw - MENU_W - EDGE));
    const originX = Math.max(16, Math.min(MENU_W - 16, r.left + r.width / 2 - left));
    setPos({
      top: up ? r.top - 8 - height : r.bottom + 8,
      left,
      origin: `${originX}px ${up ? "100%" : "0%"}`,
      up,
    });
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("[role=menuitem]:not([aria-disabled=true])")?.focus();
    const outside = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!menu.current?.contains(n) && !button.current?.contains(n)) close(false);
    };
    const dismiss = () => close(false);
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [open, close]);

  const onKeyDown = (e: KeyboardEvent) => {
    const all = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]:not([aria-disabled=true])") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => all[(i + all.length) % all.length]?.focus();
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(all.length - 1);
    else if (e.key === "Escape") close();
    else if (e.key === "Tab") close(false);
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  const pick = (item: MenuItem) => {
    if (item.disabled) return;
    haptic();
    if (item.href) setTimeout(() => close(false), 0);
    else close();
    item.run?.();
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        data-open={open || undefined}
        onClick={() => {
          haptic("tap");
          setOpen((v) => !v);
        }}
      >
        {children}
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menu}
            id={`${id}-menu`}
            className={`pd-menu glass${pos.up ? " up" : ""}`}
            role="menu"
            aria-label={t(label)}
            onKeyDown={onKeyDown}
            style={{ top: pos.top, left: pos.left, width: MENU_W, transformOrigin: pos.origin } as CSSProperties}
          >
            {items.map((item) => {
              const body = (
                <>
                  <span className="pd-label">{t(item.label)}</span>
                  <Icon name={item.icon} className="pd-icon" />
                </>
              );
              const cls = `pd-item${item.destructive ? " destructive" : ""}`;
              return item.href && !item.disabled ? (
                <a
                  key={item.key}
                  role="menuitem"
                  tabIndex={-1}
                  className={cls}
                  href={item.href}
                  target={item.external ? "_blank" : undefined}
                  rel={item.external ? "noopener noreferrer" : undefined}
                  onClick={() => pick(item)}
                >
                  {body}
                </a>
              ) : (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={cls}
                  aria-disabled={item.disabled || undefined}
                  onClick={() => pick(item)}
                >
                  {body}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
