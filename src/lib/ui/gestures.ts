import { useEffect, useSyncExternalStore, useRef, type RefObject } from "react";
import { haptic, motionReduced } from "./perf";
import { setNavIntent, velocityTracker } from "./motion";
import { springTiming, springTo, springTransition } from "./spring";
import { refreshOnScreen } from "../api";

export interface GesturePrefs {
  edgeBack: boolean;
  tabSwipe: boolean;
  rowSwipe: boolean;
  longPress: boolean;
}
const KEY = "pos.gestures.v1";
const DEFAULTS: GesturePrefs = {
  edgeBack: true,
  tabSwipe: true,
  rowSwipe: true,
  longPress: true,
};

function read(): GesturePrefs {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return {
      ...DEFAULTS,
      ...(v && typeof v === "object" ? pickBooleans(v) : {}),
    };
  } catch {
    return DEFAULTS;
  }
}
function pickBooleans(v: Record<string, unknown>): Partial<GesturePrefs> {
  const out: Partial<GesturePrefs> = {};
  for (const k of Object.keys(DEFAULTS) as (keyof GesturePrefs)[]) if (typeof v[k] === "boolean") out[k] = v[k];
  return out;
}

let prefs: GesturePrefs = typeof window === "undefined" ? DEFAULTS : read();
const listeners = new Set<() => void>();

export const getGestures = () => prefs;
export function setGestures(patch: Partial<GesturePrefs>): GesturePrefs {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
  listeners.forEach((l) => l());
  return prefs;
}
export function useGestures(): GesturePrefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
    () => prefs,
  );
}

const BLOCKERS = ".sheet-root, .qs-root, .tour-root, .lightbox, .row-menu-root";
const NO_TAB_SWIPE =
  "input, textarea, select, [contenteditable='true'], .tabbar, .fab, .bulk-bar, .composer, .seg, .chips, [data-swipe-row], .qr, canvas, video, [data-no-swipe], [data-swipe-dismiss]";

export const isTouchDevice = () => typeof window !== "undefined" && ("ontouchstart" in window || navigator.maxTouchPoints > 0);

function isStandalone() {
  return matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}
function browserOwnsEdgeSwipe() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
  return ios && !isStandalone();
}

function inHorizontalScroller(el: Element | null): boolean {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollWidth > n.clientWidth + 2) {
      const o = getComputedStyle(n).overflowX;
      if (o === "auto" || o === "scroll") return true;
    }
  }
  return false;
}

function rafSetter(name: string, full: number) {
  const root = document.documentElement;
  let frame = 0;
  let value = 0;
  const paint = () => {
    frame = 0;
    root.style.setProperty(name, `${value.toFixed(1)}px`);
    root.style.setProperty(`${name}-p`, Math.min(1, Math.abs(value) / full).toFixed(3));
  };
  return {
    set(v: number) {
      value = v;
      if (!frame) frame = requestAnimationFrame(paint);
    },
    clear() {
      cancelAnimationFrame(frame);
      frame = 0;
      root.style.removeProperty(name);
      root.style.removeProperty(`${name}-p`);
    },
  };
}

const EDGE = 26;

const backButton = () => document.querySelector<HTMLButtonElement>(".page [data-back]");

export function inEdgeZone(x: number): boolean {
  return x <= EDGE && prefs.edgeBack && isTouchDevice() && !browserOwnsEdgeSwipe() && !!backButton() && !document.querySelector(BLOCKERS);
}

export function useEdgeSwipeBack() {
  const { edgeBack } = useGestures();
  useEffect(() => {
    if (!edgeBack || !isTouchDevice() || browserOwnsEdgeSwipe()) return;
    const root = document.documentElement;
    const edge = rafSetter("--edge", 90);
    const vt = velocityTracker();
    let startX = 0,
      startY = 0,
      t0 = 0,
      dx = 0,
      tracking = false,
      locked = false,
      armed = false,
      timer: ReturnType<typeof setTimeout> | undefined;

    const reset = () => {
      delete root.dataset.edge;
      root.removeAttribute("data-edge-armed");
      root.style.removeProperty("--edge-settle");
      edge.clear();
    };
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const x = e.touches[0].clientX;
      if (x > EDGE || document.querySelector(BLOCKERS) || !backButton()) return;
      startX = x;
      startY = e.touches[0].clientY;
      t0 = performance.now();
      dx = 0;
      tracking = true;
      locked = false;
      armed = false;
      vt.reset();
      vt.track(0);
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const mx = e.touches[0].clientX - startX;
      const my = e.touches[0].clientY - startY;
      if (!locked) {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        if (mx <= 0 || Math.abs(my) > Math.abs(mx)) {
          tracking = false;
          return;
        }
        locked = true;
        clearTimeout(timer);
        root.dataset.edge = "dragging";
      }
      if (e.cancelable) e.preventDefault();
      dx = Math.max(0, mx);
      const w = window.innerWidth;
      const nowArmed = dx > w * 0.33;
      if (nowArmed !== armed) {
        armed = nowArmed;
        root.toggleAttribute("data-edge-armed", armed);
        if (armed) haptic("nav");
      }
      vt.track(dx);
      edge.set(dx);
    };
    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!locked) return;
      const v = dx / Math.max(1, performance.now() - t0);
      const go = armed || (v > 0.6 && dx > 50);
      root.dataset.edge = "settling";
      root.removeAttribute("data-edge-armed");
      const w = window.innerWidth;
      const settle = springTo(dx, go ? w : 0, vt.velocity(), "snappy");
      root.style.setProperty("--edge-settle", springTiming(settle));
      edge.set(go ? w : 0);
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          if (go) {
            haptic("nav");
            setNavIntent("swiped");
            backButton()?.click();
          }
          requestAnimationFrame(reset);
        },
        motionReduced() ? 0 : go ? 200 : Math.max(320, Math.min(settle.duration, 560)),
      );
    };

    addEventListener("touchstart", onStart, { passive: true });
    addEventListener("touchmove", onMove, { passive: false });
    addEventListener("touchend", onEnd, { passive: true });
    addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      removeEventListener("touchstart", onStart);
      removeEventListener("touchmove", onMove);
      removeEventListener("touchend", onEnd);
      removeEventListener("touchcancel", onEnd);
      clearTimeout(timer);
      reset();
    };
  }, [edgeBack]);
}

const LEAN = 46;
const lean = (dx: number) => Math.sign(dx) * LEAN * (1 - 1 / (Math.abs(dx) / 160 + 1));

export function useTabSwipe(enabled: boolean, tabs: string[], current: number, go: (to: string) => void) {
  const { tabSwipe } = useGestures();
  const key = tabs.join("|");
  useEffect(() => {
    if (!enabled || !tabSwipe || current < 0 || !isTouchDevice()) return;
    const root = document.documentElement;
    const drag = rafSetter("--tab-drag", LEAN);
    const vt = velocityTracker();
    let shown = 0;
    let startX = 0,
      startY = 0,
      t0 = 0,
      dx = 0,
      tracking = false,
      locked = false,
      end = false,
      timer: ReturnType<typeof setTimeout> | undefined;

    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      const x = e.touches[0].clientX;
      const target = e.target as Element | null;
      if (x < EDGE + 6 || x > window.innerWidth - EDGE - 6) return;
      if (document.querySelector(BLOCKERS) || target?.closest(NO_TAB_SWIPE) || inHorizontalScroller(target)) return;
      if (document.documentElement.dataset.pull) return;
      startX = x;
      startY = e.touches[0].clientY;
      t0 = performance.now();
      dx = 0;
      shown = 0;
      tracking = true;
      locked = false;
      vt.reset();
      vt.track(0);
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const mx = e.touches[0].clientX - startX;
      const my = e.touches[0].clientY - startY;
      if (!locked) {
        if (Math.abs(mx) < 14 && Math.abs(my) < 14) return;
        if (Math.abs(mx) < Math.abs(my) * 1.8) {
          tracking = false;
          return;
        }
        const next = current + (mx < 0 ? 1 : -1);
        end = next < 0 || next >= tabs.length;
        locked = true;
        clearTimeout(timer);
        root.dataset.tabDrag = end ? "end" : mx < 0 ? "next" : "prev";
      }
      dx = mx;
      shown = end ? lean(dx) * 0.3 : lean(dx);
      vt.track(shown);
      drag.set(shown);
    };
    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!locked) return;
      const v = Math.abs(dx) / Math.max(1, performance.now() - t0);
      const next = current + (dx < 0 ? 1 : -1);
      const go_ = !end && next >= 0 && next < tabs.length && (Math.abs(dx) > 96 || (v > 0.55 && Math.abs(dx) > 48));
      const settle = springTo(shown, 0, vt.velocity(), go_ ? "snappy" : "bouncy");
      root.style.setProperty("--tab-settle", springTiming(settle));
      root.dataset.tabDrag = "settling";
      drag.set(0);
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          delete root.dataset.tabDrag;
          root.style.removeProperty("--tab-settle");
          drag.clear();
        },
        motionReduced() ? 0 : Math.max(300, settle.duration),
      );
      if (go_) {
        haptic("nav");
        setNavIntent(dx < 0 ? "tab-next" : "tab-prev");
        go(tabs[next]);
      }
    };

    addEventListener("touchstart", onStart, { passive: true });
    addEventListener("touchmove", onMove, { passive: true });
    addEventListener("touchend", onEnd, { passive: true });
    addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      removeEventListener("touchstart", onStart);
      removeEventListener("touchmove", onMove);
      removeEventListener("touchend", onEnd);
      removeEventListener("touchcancel", onEnd);
      clearTimeout(timer);
      delete root.dataset.tabDrag;
      root.style.removeProperty("--tab-settle");
      drag.clear();
    };
  }, [enabled, tabSwipe, key, current, go]);
}

const MAX = 140;
const TRIGGER = 70;
const HOLD = 54;
const MIN_SPIN_MS = 600;
const SETTLE_MS = 480;

const PULL_BLOCKERS = ".sheet-root, .qs-root, .tour-root, .lightbox";
const NO_START = "input, textarea, select, [contenteditable='true'], .tabbar, .fab, .bulk-bar, .composer, .seg";

const rubber = (dy: number) => MAX * (1 - 1 / ((dy * 0.9) / MAX + 1));

function scrolledAncestor(el: Element | null): boolean {
  for (let n = el; n && n !== document.body; n = n.parentElement) {
    if (n.scrollTop > 0 && n.scrollHeight > n.clientHeight) return true;
  }
  return false;
}

function indicator(): HTMLElement {
  let el = document.querySelector<HTMLElement>(".ptr");
  if (el) return el;
  el = document.createElement("div");
  el.className = "ptr";
  el.setAttribute("aria-hidden", "true");
  el.innerHTML =
    '<svg class="ptr-arrow" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" ' +
    'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M6 13l6 6 6-6"/></svg>' +
    '<span class="ptr-ring"></span>';
  document.body.append(el);
  return el;
}

export function usePullToRefresh(enabled: boolean) {
  useEffect(() => {
    if (!enabled || typeof window === "undefined" || !("ontouchstart" in window)) return;
    const root = document.documentElement;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let locked = false;
    let armed = false;
    let busy = false;
    let frame = 0;
    let dist = 0;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const paint = () => {
      frame = 0;
      root.style.setProperty("--pull", `${dist.toFixed(1)}px`);
      root.style.setProperty("--pull-p", Math.min(1, dist / TRIGGER).toFixed(3));
    };
    const set = (d: number) => {
      dist = d;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const settle = () => {
      root.dataset.pull = "settling";
      set(0);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        if (root.dataset.pull !== "settling") return;
        delete root.dataset.pull;
        root.style.removeProperty("--pull");
        root.style.removeProperty("--pull-p");
      }, SETTLE_MS);
    };

    const onStart = (e: TouchEvent) => {
      if (busy || e.touches.length !== 1 || window.scrollY > 0) return;
      const target = e.target as Element | null;
      if (document.querySelector(PULL_BLOCKERS) || target?.closest(NO_START) || scrolledAncestor(target)) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      tracking = true;
      locked = false;
      armed = false;
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!locked) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) || window.scrollY > 0) {
          tracking = false;
          return;
        }
        locked = true;
        clearTimeout(settleTimer);
        indicator();
        root.dataset.pull = "pulling";
      }
      const d = rubber(Math.max(0, dy));
      if (d >= TRIGGER !== armed) {
        armed = d >= TRIGGER;
        root.toggleAttribute("data-pull-armed", armed);
        if (armed) haptic("nav");
      }
      set(d);
    };
    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!locked) return;
      root.removeAttribute("data-pull-armed");
      if (!armed) return settle();
      busy = true;
      root.dataset.pull = "refreshing";
      set(HOLD);
      haptic("tap");
      const minimum = new Promise((r) => setTimeout(r, MIN_SPIN_MS));
      void Promise.all([refreshOnScreen().catch(() => undefined), minimum]).then(() => {
        busy = false;
        settle();
      });
    };

    addEventListener("touchstart", onStart, { passive: true });
    addEventListener("touchmove", onMove, { passive: true });
    addEventListener("touchend", onEnd, { passive: true });
    addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      removeEventListener("touchstart", onStart);
      removeEventListener("touchmove", onMove);
      removeEventListener("touchend", onEnd);
      removeEventListener("touchcancel", onEnd);
      cancelAnimationFrame(frame);
      clearTimeout(settleTimer);
      delete root.dataset.pull;
      root.removeAttribute("data-pull-armed");
      root.style.removeProperty("--pull");
      root.style.removeProperty("--pull-p");
    };
  }, [enabled]);
}

export function useSwipeDismiss<T extends HTMLElement>(ref: RefObject<T | null>, onDismiss?: () => void) {
  const { rowSwipe } = useGestures();
  const cb = useRef(onDismiss);
  useEffect(() => {
    cb.current = onDismiss;
  }, [onDismiss]);
  const enabled = !!onDismiss && rowSwipe;

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || !isTouchDevice()) return;
    const vt = velocityTracker();
    let id = -1;
    let x0 = 0;
    let y0 = 0;
    let dx = 0;
    let locked = false;
    let gone = false;
    let swallowUntil = 0;
    let restore: ReturnType<typeof setTimeout> | undefined;

    const paint = (x: number, transition: string) => {
      const w = el.offsetWidth || 320;
      const p = Math.min(1, Math.abs(x) / w);
      el.style.transition = transition;
      el.style.transform = x ? `translate3d(${x.toFixed(1)}px, 0, 0) rotate(${((x / w) * 3.5).toFixed(2)}deg)` : "";
      el.style.opacity = x ? (1 - p * 0.7).toFixed(3) : "";
    };

    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || !e.isPrimary || gone || inEdgeZone(e.clientX)) return;
      id = e.pointerId;
      x0 = e.clientX;
      y0 = e.clientY;
      dx = 0;
      locked = false;
      vt.reset();
      vt.track(0);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      const mx = e.clientX - x0;
      const my = e.clientY - y0;
      if (!locked) {
        if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
        if (Math.abs(mx) < Math.abs(my) * 1.4) {
          id = -1;
          return;
        }
        locked = true;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {}
        el.setAttribute("data-swiping", "");
      }
      dx = mx;
      vt.track(mx);
      paint(mx, "none");
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = -1;
      if (!locked) return;
      locked = false;
      swallowUntil = performance.now() + 400;
      el.removeAttribute("data-swiping");
      const v = vt.velocity();
      const w = el.offsetWidth || 320;
      const fling = e.type !== "pointercancel" && (Math.abs(dx) > w * 0.38 || (Math.abs(v) > 0.55 && Math.abs(dx) > 36 && Math.sign(v) === Math.sign(dx)));
      if (fling) {
        gone = true;
        const to = Math.sign(dx) * (w + 48);
        const s = springTo(dx, to, v, "glide");
        paint(to, `${springTransition("transform", s)}, opacity ${Math.min(s.duration, 300)}ms ease-out`);
        haptic("tap");
        setTimeout(() => cb.current?.(), Math.min(240, s.duration));
        clearTimeout(restore);
        restore = setTimeout(() => {
          if (!el.isConnected) return;
          gone = false;
          paint(0, `${springTransition("transform", springTo(to, 0, 0, "bouncy"))}, opacity 0.3s ease`);
        }, 1400);
      } else {
        const s = springTo(dx, 0, v, "bouncy");
        paint(0, `${springTransition("transform", s)}, opacity 0.25s ease`);
      }
    };
    const click = (e: MouseEvent) => {
      if (performance.now() < swallowUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("click", click, true);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("click", click, true);
      clearTimeout(restore);
      el.removeAttribute("data-swiping");
      el.style.removeProperty("transition");
      el.style.removeProperty("transform");
      el.style.removeProperty("opacity");
    };
  }, [ref, enabled]);
}
