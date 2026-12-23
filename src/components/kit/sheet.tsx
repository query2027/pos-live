import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { I } from "../icons";
import { haptic, motionReduced } from "../../lib/ui/perf";
import { play } from "../../lib/ui/sound";
import { rubberBand, velocityTracker } from "../../lib/ui/motion";
import { springTo, springTransition } from "../../lib/ui/spring";
import { useT } from "../../lib/i18n";
import { Spinner } from "./feedback";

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
