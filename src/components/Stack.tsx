import { Children, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { haptic, motionReduced } from "../lib/ui/perf";
import { play } from "../lib/ui/sound";
import { useT } from "../lib/i18n";

const PEEK = 2;
const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function Stack({ children, label, icon, className = "" }: { children: ReactNode; label: string; icon?: ReactNode; className?: string }) {
  const t = useT();
  const id = useId();
  const items = Children.toArray(children);
  const [open, setOpen] = useState(false);
  const pile = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const before = useRef<Map<string, Box> | null>(null);
  const stacked = items.length > 1 && !open;

  const measure = () => {
    const el = pile.current;
    if (!el) return null;
    const o = el.getBoundingClientRect();
    const map = new Map<string, Box>();
    for (const item of el.querySelectorAll<HTMLElement>(":scope > .stack-item")) {
      const r = item.getBoundingClientRect();
      if (r.width) map.set(item.dataset.key!, { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height });
    }
    return map;
  };

  const flip = (next: boolean) => {
    if (next === open) return;
    haptic();
    play(next ? "open" : "close");
    before.current = motionReduced() || document.documentElement.dataset.perf === "lite" ? null : measure();
    if (!next && pile.current?.contains(document.activeElement)) toggle.current?.focus();
    setOpen(next);
  };

  useLayoutEffect(() => {
    const first = before.current;
    before.current = null;
    const el = pile.current;
    if (!first || !el) return;
    const o = el.getBoundingClientRect();
    const round = getComputedStyle(el).getPropertyValue("--stack-r").trim() || "20px";
    el.querySelectorAll<HTMLElement>(":scope > .stack-item").forEach((item, i) => {
      const was = first.get(item.dataset.key!);
      const r = item.getBoundingClientRect();
      if (!r.width) return;
      const delay = open ? Math.min(i, 5) * 28 : 0;
      if (!was) {
        item.animate(
          [
            { opacity: 0, transform: "translate3d(0, -14px, 0) scale(0.96)" },
            { opacity: 1, transform: "none" },
          ],
          {
            duration: 420,
            delay,
            easing: EASE,
            fill: "backwards",
          },
        );
        return;
      }
      const s = was.w / r.width;
      const dx = was.x - (r.left - o.left);
      const dy = was.y - (r.top - o.top);
      const end = getComputedStyle(item).transform;
      const cut = Math.max(0, r.height - was.h / s);
      item.animate(
        [
          { transform: `translate(${dx}px, ${dy}px) scale(${s}) ${end === "none" ? "" : end}`.trim(), clipPath: `inset(0 0 ${cut}px 0 round ${round})` },
          { transform: end, clipPath: `inset(0 0 0 0 round ${round})` },
        ],
        { duration: 520, delay, easing: EASE, fill: "backwards" },
      );
    });
  }, [open]);

  if (items.length < 2)
    return (
      <div className={`stack single ${className}`} data-open="">
        {items}
      </div>
    );

  return (
    <div className={`stack-group ${className}`}>
      <div className="stack-bar">
        <span className="stack-label">
          {icon}
          {t(label)}
          <span className="stack-count">{items.length}</span>
        </span>
        <button ref={toggle} type="button" className="stack-toggle" aria-expanded={open} aria-controls={id} onClick={() => flip(!open)}>
          {t(open ? "Show less" : "Show all")}
        </button>
      </div>
      <div
        ref={pile}
        id={id}
        className="stack"
        data-open={open ? "" : undefined}
        style={{ "--peek": Math.min(PEEK, items.length - 1) } as CSSProperties}
        onClick={(e) => {
          if (!stacked) return;
          const target = e.target as Element;
          if (target.closest("a, button, input, select, textarea, [role='button']")) return;
          flip(true);
        }}
      >
        {items.map((node, i) => {
          const behind = stacked && i > 0;
          const key = String((node as { key?: string | number | null }).key ?? i);
          return (
            <div
              key={key}
              data-key={key}
              className="stack-item"
              data-depth={stacked ? Math.min(i, PEEK + 1) : undefined}
              inert={behind}
              aria-hidden={behind || undefined}
            >
              {node}
            </div>
          );
        })}
      </div>
    </div>
  );
}
