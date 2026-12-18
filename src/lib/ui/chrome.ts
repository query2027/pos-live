import { useEffect } from "react";
import { useLocation } from "react-router";

const root = () => document.documentElement;

export function useChromeAutoHide() {
  const { pathname } = useLocation();
  useEffect(() => {
    root().dataset.chrome = "shown";
  }, [pathname]);
  useEffect(() => {
    let last = scrollY;
    let acc = 0;
    let raf = 0;
    const set = (v: "shown" | "hidden") => {
      if (root().dataset.chrome !== v) root().dataset.chrome = v;
    };
    const run = () => {
      raf = 0;
      const y = scrollY;
      const dy = y - last;
      last = y;
      if (root().dataset.kb === "open") return;
      const nearEnd = innerHeight + y >= document.documentElement.scrollHeight - 24;
      if (y < 80 || nearEnd) {
        acc = 0;
        return set("shown");
      }
      acc = Math.sign(dy) === Math.sign(acc) ? acc + dy : dy;
      if (acc > 36) set("hidden");
      else if (acc < -12) set("shown");
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(run);
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => {
      removeEventListener("scroll", onScroll);
      cancelAnimationFrame(raf);
      root().dataset.chrome = "shown";
    };
  }, []);
}

function syncSystemBars() {
  const bg = getComputedStyle(root()).getPropertyValue("--bg").trim() || "#f2f2f7";
  let tags = document.querySelectorAll('meta[name="theme-color"]');
  if (!tags.length) {
    const m = document.createElement("meta");
    m.name = "theme-color";
    document.head.appendChild(m);
    tags = document.querySelectorAll('meta[name="theme-color"]');
  }
  tags.forEach((m, i) => {
    if (i > 0) return m.remove();
    m.removeAttribute("media");
    if (m.getAttribute("content") !== bg) m.setAttribute("content", bg);
  });
}

export type ImmersivePref = "auto" | "on" | "off";
const KEY = "pos.immersive";
const isFullscreenApp = () => typeof matchMedia !== "undefined" && matchMedia("(display-mode: fullscreen)").matches;
// The installed app already launches full screen (see the manifest), so the browser's Fullscreen API, and its "exit full screen" toast, is not needed.
export const immersiveSupported = () =>
  typeof document !== "undefined" && !!document.documentElement.requestFullscreen && /Android/i.test(navigator.userAgent) && !isFullscreenApp();

const isStandalone = () =>
  typeof matchMedia !== "undefined" &&
  (matchMedia("(display-mode: standalone)").matches ||
    matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

export function getImmersivePref(): ImmersivePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "1" || v === "on" ? "on" : v === "0" || v === "off" ? "off" : "auto";
  } catch {
    return "auto";
  }
}

const TWA_KEY = "pos.twa";
function isTwa(): boolean {
  if (typeof document === "undefined") return false;
  try {
    if (sessionStorage.getItem(TWA_KEY) === "1") return true;
    const yes = document.referrer.startsWith("android-app://") || new URLSearchParams(location.search).get("source") === "twa";
    if (yes) sessionStorage.setItem(TWA_KEY, "1");
    return yes;
  } catch {
    return document.referrer.startsWith("android-app://");
  }
}

function getImmersive(): boolean {
  return immersiveSupported() && getImmersivePref() === "on";
}

async function enter() {
  if (document.fullscreenElement) return;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {}
}

let armed = false;
function arm() {
  if (armed) return;
  armed = true;
  const onTap = () => {
    if (!getImmersive()) return;
    void enter();
  };
  addEventListener("pointerup", onTap, { passive: true });
}

function refreshImmersive() {
  if (!immersiveSupported()) return;
  const on = getImmersive();
  root().dataset.immersive = on ? "on" : "off";
  if (on) arm();
  else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

export function setImmersivePref(p: ImmersivePref) {
  try {
    localStorage.setItem(KEY, p);
  } catch {}
  refreshImmersive();
  if (getImmersive()) void enter();
}

export function initChrome() {
  if (isStandalone()) root().dataset.standalone = "";
  if (isTwa()) root().dataset.twa = "";
  refreshImmersive();
  syncSystemBars();
  const resync = () => requestAnimationFrame(syncSystemBars);
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", resync);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") resync();
  });
  initScrollState();
}

/**
 * Marks the document as scrolled once the large title starts to leave, so the
 * navigation bar can gain its material and compact title. Browsers with
 * scroll-driven animations do this on the compositor; this flag is the
 * fallback and only changes when the threshold is crossed.
 */
function initScrollState() {
  let raf = 0;
  const apply = () => {
    raf = 0;
    const next = scrollY > 44 ? "1" : "0";
    if (root().dataset.scrolled !== next) root().dataset.scrolled = next;
  };
  addEventListener(
    "scroll",
    () => {
      if (!raf) raf = requestAnimationFrame(apply);
    },
    { passive: true },
  );
  apply();
}

type ThemePref = "auto" | "light" | "dark";
type TextPref = "default" | "large" | "larger";
export interface DisplayPrefs {
  theme: ThemePref;
  text: TextPref;
  contrast: boolean;
  reduceMotion: boolean;
}

const DISPLAY_KEY = "pos.display";
const DEFAULTS: DisplayPrefs = {
  theme: "auto",
  text: "default",
  contrast: false,
  reduceMotion: false,
};

export function getDisplay(): DisplayPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(DISPLAY_KEY) || "{}") as Partial<DisplayPrefs>;
    return {
      theme: raw.theme === "light" || raw.theme === "dark" ? raw.theme : "auto",
      text: raw.text === "large" || raw.text === "larger" ? raw.text : "default",
      contrast: raw.contrast === true,
      reduceMotion: raw.reduceMotion === true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function applyDisplay(p: DisplayPrefs = getDisplay()) {
  const d = document.documentElement.dataset;
  if (p.theme === "auto") delete d.theme;
  else d.theme = p.theme;
  const scheme = p.theme === "auto" ? "light dark" : p.theme;
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", scheme);
  if (p.text === "default") delete d.text;
  else d.text = p.text;
  if (p.contrast) d.contrast = "more";
  else delete d.contrast;
  if (p.reduceMotion) d.motion = "reduce";
  else delete d.motion;
  requestAnimationFrame(syncSystemBars);
}

export function setDisplay(patch: Partial<DisplayPrefs>): DisplayPrefs {
  const next = { ...getDisplay(), ...patch };
  try {
    localStorage.setItem(DISPLAY_KEY, JSON.stringify(next));
  } catch {}
  applyDisplay(next);
  return next;
}

const EDITABLE = /^(INPUT|TEXTAREA)$/;
const NOT_TYPED = /^(checkbox|radio|range|color|file|button|submit|reset|image|hidden)$/i;

function isTypingTarget(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  if (!EDITABLE.test(el.tagName)) return false;
  return !(el instanceof HTMLInputElement && NOT_TYPED.test(el.type));
}

let started = false;

export function initKeyboard() {
  if (started || typeof window === "undefined") return;
  started = true;
  const root = document.documentElement;
  const vv = window.visualViewport;
  const touch = matchMedia("(pointer: coarse)");
  let frame = 0;

  const update = () => {
    frame = 0;
    const height = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    const typing = touch.matches && isTypingTarget(document.activeElement);
    const covered = Math.max(0, window.innerHeight - height - top);
    const kb = typing && covered > 60 ? Math.round(covered) : 0;
    root.style.setProperty("--vvh", `${Math.round(height)}px`);
    root.style.setProperty("--vv-top", `${Math.round(top)}px`);
    root.style.setProperty("--kb", `${kb}px`);
    if (typing) root.dataset.kb = "open";
    else delete root.dataset.kb;
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };

  vv?.addEventListener("resize", schedule);
  vv?.addEventListener("scroll", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener("orientationchange", () => setTimeout(schedule, 350));

  document.addEventListener("focusin", (e) => {
    schedule();
    const el = e.target as Element | null;
    if (!touch.matches || !isTypingTarget(el)) return;
    window.setTimeout(() => revealField(el), 320);
  });
  document.addEventListener("focusout", () => {
    window.setTimeout(schedule, 60);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || !touch.matches) return;
    const el = e.target as HTMLElement | null;
    if (!(el instanceof HTMLInputElement) || NOT_TYPED.test(el.type) || !el.closest(".field") || el.closest("form")) return;
    const scope = el.closest(".sheet, main, [role='dialog']") ?? document.body;
    const fields = [...scope.querySelectorAll<HTMLElement>("input, textarea, select")].filter(
      (f) => isTypingTarget(f) && !f.matches(":disabled, [readonly]") && f.getClientRects().length > 0 && getComputedStyle(f).visibility === "visible",
    );
    const next = fields[fields.indexOf(el) + 1];
    e.preventDefault();
    if (next) next.focus();
    else el.blur();
  });

  update();
}

function revealField(el: HTMLElement) {
  if (!el.isConnected || document.activeElement !== el) return;
  const vv = window.visualViewport;
  const top = vv ? vv.offsetTop : 0;
  const bottom = top + (vv ? vv.height : window.innerHeight);
  const r = el.getBoundingClientRect();
  const margin = 24;
  if (r.top >= top + 64 && r.bottom <= bottom - margin) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion;
  el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
}
