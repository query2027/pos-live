import { motionReduced } from "./perf";

type NavIntent = "back" | "swiped" | "tab-next" | "tab-prev";
export type Enter = "push" | "fade" | NavIntent;

const INTENT_MS = 1200;
let intent: { kind: NavIntent; at: number } | null = null;
let firstScreen = true;

export function setNavIntent(kind: NavIntent) {
  intent = { kind, at: performance.now() };
}

export function setBackIntent() {
  if (intent?.kind === "swiped" && performance.now() - intent.at < INTENT_MS) return;
  setNavIntent("back");
}

export function arrival(push: boolean, pop: boolean): Enter {
  const fresh = intent && performance.now() - intent.at < INTENT_MS ? intent.kind : null;
  if (firstScreen) {
    firstScreen = false;
    return "fade";
  }
  if (fresh) return fresh;
  if (pop) return "back";
  return push ? "push" : "fade";
}

export function velocityTracker() {
  let samples: { v: number; t: number }[] = [];
  return {
    reset() {
      samples = [];
    },
    track(value: number) {
      const t = performance.now();
      samples.push({ v: value, t });
      while (samples.length > 2 && t - samples[0].t > 100) samples.shift();
    },
    velocity(): number {
      if (samples.length < 2) return 0;
      const a = samples[0];
      const b = samples[samples.length - 1];
      if (performance.now() - b.t > 80) return 0;
      return (b.v - a.v) / Math.max(1, b.t - a.t);
    },
  };
}

export function rubberBand(d: number, limit: number, k = 0.55): number {
  const s = Math.sign(d);
  const a = Math.abs(d);
  return s * (1 - 1 / ((a * k) / limit + 1)) * limit;
}

export function initTouchPress() {
  if (typeof document === "undefined") return;
  document.addEventListener("touchstart", () => {}, { passive: true });
}

export function initPointerGlow() {
  if (typeof matchMedia !== "function" || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  let frame = 0;
  let last: PointerEvent | null = null;
  const apply = () => {
    frame = 0;
    const e = last;
    if (lite()) return;
    const el = (e?.target as Element | null)?.closest?.(".hero") as HTMLElement | null;
    if (!e || !el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${Math.round(e.clientX - r.left)}px`);
    el.style.setProperty("--my", `${Math.round(e.clientY - r.top)}px`);
  };
  document.addEventListener(
    "pointermove",
    (e) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    },
    { passive: true },
  );
}

const TILT = [
  "a.card",
  "button.card",
  ".tile",
  ".action:not([aria-disabled='true'])",
  ".quick button",
  ".hub-tile",
  ".stat.tap",
  ".insight-card",
  ".choice",
  ".ai-scan-card",
  ".info-card.tap",
].join(", ");

const LIGHT = [
  ".btn",
  ".circle-btn",
  ".chip",
  ".mini-btn",
  ".pill-btn",
  ".tab-orb",
  ".fab",
  ".swipe-act",
  ".menu-picker",
  ".toast-action",
  ".row-menu-cancel",
].join(", ");

const lite = () => document.documentElement.dataset.perf === "lite";
const disabled = (el: Element) => el.matches(":disabled, [aria-disabled='true']") || !!el.closest("[inert]");

interface Press {
  id: number;
  el: HTMLElement;
  x: number;
  y: number;
  kind: "tilt" | "light";
  light?: HTMLElement;
}

let current: Press | null = null;
const releaseTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

function setTiltVars(el: HTMLElement, x: number, y: number, r: DOMRect) {
  const px = Math.min(1, Math.max(0, (x - r.left) / Math.max(1, r.width)));
  const py = Math.min(1, Math.max(0, (y - r.top) / Math.max(1, r.height)));
  el.style.setProperty("--px", px.toFixed(3));
  el.style.setProperty("--py", py.toFixed(3));
}

function startTilt(el: HTMLElement, e: PointerEvent) {
  const r = el.getBoundingClientRect();
  const amp = Math.min(6.5, Math.max(1.6, 620 / Math.max(r.width, r.height)));
  clearTimeout(releaseTimers.get(el));
  el.removeAttribute("data-release");
  el.style.setProperty("--tilt", `${amp.toFixed(2)}deg`);
  setTiltVars(el, e.clientX, e.clientY, r);
  el.setAttribute("data-press", "");
}

function endTilt(el: HTMLElement) {
  el.removeAttribute("data-press");
  el.setAttribute("data-release", "");
  clearTimeout(releaseTimers.get(el));
  releaseTimers.set(
    el,
    setTimeout(() => {
      el.removeAttribute("data-release");
      el.style.removeProperty("--px");
      el.style.removeProperty("--py");
      el.style.removeProperty("--tilt");
    }, 650),
  );
}

function startLight(el: HTMLElement, e: PointerEvent): HTMLElement {
  const r = el.getBoundingClientRect();
  const host = document.createElement("span");
  host.className = "touch-light";
  host.setAttribute("aria-hidden", "true");
  const size = Math.hypot(r.width, r.height) * 1.15;
  host.style.setProperty("--lx", `${(e.clientX - r.left).toFixed(1)}px`);
  host.style.setProperty("--ly", `${(e.clientY - r.top).toFixed(1)}px`);
  host.style.setProperty("--ls", `${Math.max(44, size).toFixed(0)}px`);
  host.append(document.createElement("i"));
  if (getComputedStyle(el).position === "static") el.classList.add("touch-light-host");
  el.append(host);
  return host;
}

function endLight(el: HTMLElement, host: HTMLElement) {
  host.classList.add("off");
  setTimeout(() => {
    host.remove();
    if (!el.querySelector(":scope > .touch-light")) el.classList.remove("touch-light-host");
  }, 520);
}

function release() {
  const p = current;
  current = null;
  if (!p) return;
  if (p.kind === "tilt") endTilt(p.el);
  else if (p.light) endLight(p.el, p.light);
}

export function initPressPhysics() {
  if (typeof document === "undefined") return;

  document.addEventListener(
    "pointerdown",
    (e) => {
      if (current) release();
      if (!e.isPrimary || e.button !== 0 || motionReduced() || lite()) return;
      const target = e.target as Element | null;
      if (!target?.closest) return;
      const el = target.closest<HTMLElement>(`${TILT}, ${LIGHT}`);
      if (!el || disabled(el)) return;
      const kind = el.matches(LIGHT) ? "light" : "tilt";
      current = { id: e.pointerId, el, x: e.clientX, y: e.clientY, kind };
      if (kind === "tilt") startTilt(el, e);
      else current.light = startLight(el, e);
    },
    { capture: true, passive: true },
  );

  document.addEventListener(
    "pointermove",
    (e) => {
      const p = current;
      if (!p || e.pointerId !== p.id) return;
      const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
      if (e.pointerType !== "mouse" && moved > 10) return release();
      if (p.kind === "tilt" && e.pointerType === "mouse") setTiltVars(p.el, e.clientX, e.clientY, p.el.getBoundingClientRect());
    },
    { capture: true, passive: true },
  );

  const up = (e: PointerEvent) => {
    if (current && e.pointerId === current.id) release();
  };
  document.addEventListener("pointerup", up, { capture: true, passive: true });
  document.addEventListener("pointercancel", up, { capture: true, passive: true });
  window.addEventListener("blur", release);
  document.addEventListener("scroll", () => current?.kind === "tilt" && release(), { capture: true, passive: true });

  initHeroLean();
}

function initHeroLean() {
  if (typeof matchMedia !== "function" || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  let frame = 0;
  let last: PointerEvent | null = null;
  let leaning: HTMLElement | null = null;
  const settle = (next: HTMLElement | null) => {
    if (leaning && leaning !== next) {
      leaning.removeAttribute("data-lean");
      leaning.style.removeProperty("--nx");
      leaning.style.removeProperty("--ny");
    }
    leaning = next;
    next?.setAttribute("data-lean", "");
  };
  const apply = () => {
    frame = 0;
    const e = last;
    const hero = (e?.target as Element | null)?.closest?.(".hero") as HTMLElement | null;
    const el = hero && !motionReduced() && !lite() ? hero : null;
    settle(el);
    if (!e || !el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty("--nx", ((e.clientX - r.left) / Math.max(1, r.width) - 0.5).toFixed(3));
    el.style.setProperty("--ny", ((e.clientY - r.top) / Math.max(1, r.height) - 0.5).toFixed(3));
  };
  document.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerType !== "mouse") return;
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    },
    { passive: true },
  );
  document.addEventListener(
    "pointerout",
    (e) => {
      if (e.relatedTarget) return;
      last = null;
      settle(null);
    },
    { passive: true },
  );
}
