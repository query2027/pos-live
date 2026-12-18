import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./icons";
import { haptic } from "../lib/ui/perf";
import { inEdgeZone, isTouchDevice, useGestures } from "../lib/ui/gestures";
import { play } from "../lib/ui/sound";
import { rubberBand, velocityTracker } from "../lib/ui/motion";
import { springTo, springTransition } from "../lib/ui/spring";
import { useT } from "../lib/i18n";

export interface RowAction {
  key: string;
  label: string;
  icon: IconName;
  tone: string;
  run?: () => void;
  href?: string;
  full?: boolean;
}

const ACTION_W = 78;
const HOLD_MS = 460;

let closeOpenRow: (() => void) | null = null;

function swallowLiftClick() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const swallow = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    done();
  };
  const lifted = () => {
    clearTimeout(timer);
    timer = setTimeout(done, 350);
  };
  const done = () => {
    clearTimeout(timer);
    window.removeEventListener("click", swallow, true);
    window.removeEventListener("pointerdown", done, true);
    window.removeEventListener("pointerup", lifted, true);
    window.removeEventListener("pointercancel", lifted, true);
  };
  window.addEventListener("click", swallow, true);
  window.addEventListener("pointerdown", done, true);
  window.addEventListener("pointerup", lifted, true);
  window.addEventListener("pointercancel", lifted, true);
  timer = setTimeout(done, 4000);
}

export function Swipeable({
  children,
  start = [],
  end = [],
  menu = [],
  title,
  className = "",
}: {
  children: ReactNode;
  className?: string;
  start?: RowAction[];
  end?: RowAction[];
  menu?: RowAction[];
  title: string;
}) {
  const g = useGestures();
  const t = useT();
  const wrap = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [side, setSide] = useState<"start" | "end" | null>(null);
  const st = useRef({
    id: -1,
    x: 0,
    y: 0,
    t: 0,
    dx: 0,
    base: 0,
    locked: false,
    moved: false,
    held: false,
    full: false,
    edge: false,
    timer: 0 as ReturnType<typeof setTimeout> | 0,
  });

  const swipe = g.rowSwipe && isTouchDevice() && start.length + end.length > 0;
  const hold = g.longPress && start.length + end.length + menu.length > 0;
  const startW = start.length * ACTION_W;
  const endW = end.length * ACTION_W;

  const vt = useRef(velocityTracker());
  const setX = (x: number, animate: boolean | "out", from?: number, velocity = 0) => {
    const el = content.current;
    if (!el) return;
    el.style.transition =
      animate === "out"
        ? springTransition("transform", springTo(from ?? 0, x, velocity, "glide"))
        : animate
          ? from !== undefined
            ? springTransition("transform", springTo(from, x, velocity, x ? "bouncy" : "snappy"))
            : x
              ? "transform 0.46s var(--spring-bouncy, var(--spring))"
              : "transform 0.36s var(--spring-snappy, var(--spring))"
          : "none";
    el.style.transform = x ? `translate3d(${x}px, 0, 0)` : "";
    wrap.current?.style.setProperty("--reveal-p", Math.min(1, Math.abs(x) / 160).toFixed(3));
  };
  const close = (from?: number, velocity?: number) => {
    st.current.base = 0;
    setX(0, true, from, velocity);
    setSide(null);
    if (closeOpenRow === shut) closeOpenRow = null;
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  const shut = useRef(() => closeRef.current()).current;

  useEffect(() => {
    if (!side) return;
    const off = (e: Event) => {
      if (wrap.current && e.target instanceof Node && wrap.current.contains(e.target)) return;
      closeRef.current();
    };
    const onScroll = () => closeRef.current();
    document.addEventListener("pointerdown", off, true);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", off, true);
      window.removeEventListener("scroll", onScroll);
    };
  }, [side]);
  useEffect(
    () => () => {
      clearTimeout(st.current.timer || undefined);
      if (closeOpenRow === shut) closeOpenRow = null;
    },
    [],
  );

  const run = (a: RowAction) => {
    haptic(a.full ? "success" : "tap");
    close();
    if (a.href) {
      if (/^https?:/.test(a.href)) window.open(a.href, "_blank", "noopener,noreferrer");
      else window.location.href = a.href;
    }
    a.run?.();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === "mouse" || !e.isPrimary) return;
    const s = st.current;
    s.id = e.pointerId;
    s.x = e.clientX;
    s.y = e.clientY;
    s.t = performance.now();
    vt.current.reset();
    vt.current.track(s.base);
    s.dx = 0;
    s.locked = false;
    s.moved = false;
    s.held = false;
    s.full = false;
    s.edge = inEdgeZone(e.clientX);
    if (closeOpenRow && closeOpenRow !== shut) closeOpenRow();
    if (hold) {
      clearTimeout(s.timer || undefined);
      if (!side) wrap.current?.setAttribute("data-holding", "");
      s.timer = setTimeout(() => {
        wrap.current?.removeAttribute("data-holding");
        if (s.moved || s.locked) return;
        s.held = true;
        haptic("toggleOn");
        wrap.current?.classList.add("held");
        setTimeout(() => wrap.current?.classList.remove("held"), 260);
        swallowLiftClick();
        setMenuOpen(true);
      }, HOLD_MS);
    }
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = st.current;
    if (e.pointerId !== s.id) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (!s.locked) {
      if (Math.abs(mx) < 9 && Math.abs(my) < 9) return;
      s.moved = true;
      clearTimeout(s.timer || undefined);
      wrap.current?.removeAttribute("data-holding");
      if (!swipe || s.edge || Math.abs(mx) < Math.abs(my) * 1.3) {
        s.id = -1;
        return;
      }
      s.locked = true;
      wrap.current?.setAttribute("data-dragging", "");
      try {
        content.current?.setPointerCapture(e.pointerId);
      } catch {}
    }
    let x = s.base + mx;
    const w = wrap.current?.clientWidth ?? 360;
    const fullStart = start[0]?.full;
    const fullEnd = end[0]?.full;
    if (x > 0) x = !start.length ? rubberBand(x, 28) : x > startW && !fullStart ? startW + rubberBand(x - startW, 60) : x;
    if (x < 0) x = !end.length ? rubberBand(x, 28) : -x > endW && !fullEnd ? -endW + rubberBand(x + endW, 60) : x;
    const nowFull = (x > 0 ? fullStart : fullEnd) && Math.abs(x) > w * 0.55;
    if (!!nowFull !== s.full) {
      s.full = !!nowFull;
      wrap.current?.toggleAttribute("data-full", s.full);
      haptic("nav");
    }
    wrap.current?.setAttribute("data-side", x > 0 ? "start" : "end");
    s.dx = x;
    vt.current.track(x);
    setX(x, false);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = st.current;
    clearTimeout(s.timer || undefined);
    wrap.current?.removeAttribute("data-holding");
    if (e.pointerId !== s.id) return;
    s.id = -1;
    if (!s.locked) return;
    wrap.current?.removeAttribute("data-dragging");
    wrap.current?.removeAttribute("data-full");
    const x = s.dx;
    const v = vt.current.velocity();
    if (s.full) {
      const a = x > 0 ? start[0] : end[0];
      const w = wrap.current?.clientWidth ?? 360;
      setX(x > 0 ? w : -w, "out", x, v);
      setTimeout(() => run(a), 180);
      return;
    }
    const openStart = start.length && (x > startW / 2 || (v > 0.5 && x > 24));
    const openEnd = end.length && (-x > endW / 2 || (v < -0.5 && x < -24));
    if (x > 0 && openStart) {
      s.base = startW;
      setX(startW, true, x, v);
      setSide("start");
      closeOpenRow = shut;
      play("open");
    } else if (x < 0 && openEnd) {
      s.base = -endW;
      setX(-endW, true, x, v);
      setSide("end");
      closeOpenRow = shut;
      play("open");
    } else close(x, v);
  };

  const onClickCapture = (e: React.MouseEvent) => {
    const s = st.current;
    if (s.locked || s.held || side) {
      e.preventDefault();
      e.stopPropagation();
      if (side && !s.locked) close();
      s.locked = false;
      s.held = false;
    }
  };
  const onContextMenu = (e: React.MouseEvent) => {
    if (!hold) return;
    e.preventDefault();
    clearTimeout(st.current.timer || undefined);
    if (!menuOpen) {
      haptic("toggleOn");
      setMenuOpen(true);
    }
  };

  const tray = (list: RowAction[], which: "start" | "end") =>
    list.length > 0 && (
      <div className={`swipe-tray ${which}`} aria-hidden={side !== which}>
        {list.map((a) => (
          <button key={a.key} type="button" className="swipe-act" tabIndex={side === which ? 0 : -1} style={{ background: a.tone }} onClick={() => run(a)}>
            <Icon name={a.icon} />
            <span>{t(a.label)}</span>
          </button>
        ))}
      </div>
    );

  return (
    <div ref={wrap} className={`row-wrap swipe-row ${side ? `open-${side}` : ""} ${className}`} data-swipe-row={swipe ? "" : undefined}>
      {swipe && tray(start, "start")}
      {swipe && tray(end, "end")}
      <div
        ref={content}
        className="swipe-content"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onClickCapture={onClickCapture}
        onContextMenu={onContextMenu}
      >
        {children}
      </div>
      {menuOpen && <RowMenu title={title} actions={[...start, ...end, ...menu]} onClose={() => setMenuOpen(false)} onRun={run} />}
    </div>
  );
}

function RowMenu({ title, actions, onClose, onRun }: { title: string; actions: RowAction[]; onClose: () => void; onRun: (a: RowAction) => void }) {
  const t = useT();
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    play("open");
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="row-menu-root" role="dialog" aria-modal="true" aria-label={title}>
      <div className="scrim" onClick={onClose} />
      <div className="row-menu">
        <div className="row-menu-head">{title}</div>
        <div className="row-menu-list">
          {actions.map((a, i) => (
            <button
              key={a.key}
              ref={i === 0 ? first : undefined}
              type="button"
              className="row-menu-item"
              onClick={() => {
                onClose();
                onRun(a);
              }}
            >
              <span className="row-menu-ic" style={{ background: a.tone }}>
                <Icon name={a.icon} />
              </span>
              {t(a.label)}
            </button>
          ))}
        </div>
        <button type="button" className="row-menu-cancel" onClick={onClose}>
          {t("Cancel")}
        </button>
      </div>
    </div>,
    document.body,
  );
}
