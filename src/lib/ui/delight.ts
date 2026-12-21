import { useEffect, useRef, useState, type RefObject } from "react";
import { motionReduced } from "./perf";

export const calm = () => motionReduced() || document.documentElement.dataset.perf === "lite";
const finePointer = () => typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;

export function useReveal<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const items = [...root.querySelectorAll<HTMLElement>("[data-reveal]")];
    if (calm() || typeof IntersectionObserver !== "function") {
      for (const el of items) el.dataset.shown = "";
      return;
    }
    root.dataset.revealing = "";
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          (e.target as HTMLElement).dataset.shown = "";
          io.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -6% 0px", threshold: 0.08 },
    );
    for (const el of items) io.observe(el);
    return () => {
      io.disconnect();
      delete root.dataset.revealing;
    };
  }, []);
  return ref;
}

export function useParallax<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || calm()) return;
    let tx = 0,
      ty = 0,
      x = 0,
      y = 0,
      frame = 0;
    const paint = () => {
      frame = 0;
      x += (tx - x) * 0.12;
      y += (ty - y) * 0.12;
      el.style.setProperty("--nx", x.toFixed(4));
      el.style.setProperty("--ny", y.toFixed(4));
      if (Math.abs(tx - x) > 0.001 || Math.abs(ty - y) > 0.001) frame = requestAnimationFrame(paint);
    };
    const kick = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      tx = e.clientX / Math.max(1, innerWidth) - 0.5;
      ty = e.clientY / Math.max(1, innerHeight) - 0.5;
      kick();
    };
    const leave = (e: PointerEvent) => {
      if (e.relatedTarget) return;
      tx = ty = 0;
      kick();
    };
    let sFrame = 0;
    const scroll = () => {
      if (sFrame) return;
      sFrame = requestAnimationFrame(() => {
        sFrame = 0;
        el.style.setProperty("--sy", Math.min(1, scrollY / Math.max(1, innerHeight)).toFixed(3));
      });
    };
    if (finePointer()) {
      addEventListener("pointermove", move, { passive: true });
      document.addEventListener("pointerout", leave, { passive: true });
    }
    addEventListener("scroll", scroll, { passive: true });
    scroll();
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(sFrame);
      removeEventListener("pointermove", move);
      document.removeEventListener("pointerout", leave);
      removeEventListener("scroll", scroll);
    };
  }, []);
  return ref;
}

export function useHoverTilt<T extends HTMLElement>(max = 7): RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root || calm() || !finePointer()) return;
    let frame = 0;
    let last: PointerEvent | null = null;
    let card: HTMLElement | null = null;
    const reset = (el: HTMLElement) => {
      el.removeAttribute("data-hover");
      for (const p of ["--rx", "--ry", "--gx", "--gy"]) el.style.removeProperty(p);
    };
    const apply = () => {
      frame = 0;
      const e = last;
      const next = (e?.target as Element | null)?.closest?.<HTMLElement>("[data-tilt]") ?? null;
      if (card && card !== next) reset(card);
      card = next && root.contains(next) ? next : null;
      if (!e || !card) return;
      const r = card.getBoundingClientRect();
      const px = Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width)));
      const py = Math.min(1, Math.max(0, (e.clientY - r.top) / Math.max(1, r.height)));
      card.setAttribute("data-hover", "");
      card.style.setProperty("--rx", `${((0.5 - py) * max).toFixed(2)}deg`);
      card.style.setProperty("--ry", `${((px - 0.5) * max).toFixed(2)}deg`);
      card.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
      card.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const leave = () => {
      last = null;
      if (card) reset(card);
      card = null;
    };
    root.addEventListener("pointermove", move, { passive: true });
    root.addEventListener("pointerleave", leave, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("pointermove", move);
      root.removeEventListener("pointerleave", leave);
    };
  }, [max]);
  return ref;
}

export function useCountUp(target: number, { delay = 0, ms = 1200 } = {}): number {
  const [value, setValue] = useState(() => (typeof document === "undefined" || calm() ? target : 0));
  useEffect(() => {
    if (calm()) {
      setValue(target);
      return;
    }
    let frame = 0;
    const start = performance.now() + delay;
    const tick = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - start) / ms));
      setValue(Math.round(target * (1 - (1 - k) ** 4)));
      if (k < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, delay, ms]);
  return value;
}

export function useCycle(n: number, ms: number, run = true): [number, (i: number) => void] {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!run || n < 2 || calm()) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setI((v) => (v + 1) % n);
    }, ms);
    return () => clearInterval(id);
  }, [n, ms, run]);
  return [i, setI];
}
