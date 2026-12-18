import { lastPress, play, type SoundName } from "./sound";

export type PerfPref = "auto" | "lite" | "full";
export function getPerfPref(): PerfPref {
  try {
    const v = localStorage.getItem("pos.perf");
    return v === "lite" || v === "full" ? v : "auto";
  } catch {
    return "auto";
  }
}
function isLowEnd() {
  const n = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };
  const cores = n.hardwareConcurrency ?? 8;
  const mem = n.deviceMemory ?? 8;
  return cores <= 4 || mem <= 3 || !!n.connection?.saveData;
}
export function applyPerf(pref = getPerfPref()) {
  const lite = pref === "lite" || (pref === "auto" && isLowEnd());
  document.documentElement.dataset.perf = lite ? "lite" : "full";
}
export function setPerfPref(p: PerfPref) {
  try {
    localStorage.setItem("pos.perf", p);
  } catch {}
  applyPerf(p);
}
const HAPTICS: Record<FeedbackKind, number | number[]> = {
  tap: 8,
  nav: 6,
  toggleOn: 10,
  toggleOff: 6,
  open: 0,
  close: 0,
  notify: 0,
  success: [12, 60, 22],
  money: [14, 50, 14, 50, 28],
  warn: [30, 40, 30],
};
type FeedbackKind = SoundName;
export function haptic(kind: FeedbackKind = "tap") {
  const pattern = HAPTICS[kind] ?? 0;
  if (pattern && "vibrate" in navigator)
    try {
      navigator.vibrate(pattern);
    } catch {}
  play(kind);
  if (kind === "money") void import("./celebrate").then((m) => m.burst(lastPress()));
}

export function motionReduced(): boolean {
  return document.documentElement.dataset.motion === "reduce" || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}
