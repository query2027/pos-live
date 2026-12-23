import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { I } from "../icons";
import { haptic } from "../../lib/ui/perf";
import { useT } from "../../lib/i18n";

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
