export type SoundName = "tap" | "nav" | "toggleOn" | "toggleOff" | "open" | "close" | "success" | "money" | "warn" | "notify";

export type SoundVolume = "soft" | "medium" | "loud";
export interface SoundPrefs {
  on: boolean;
  volume: SoundVolume;
}

const KEY = "pos.sound";
const LEVEL: Record<SoundVolume, number> = {
  soft: 0.45,
  medium: 0.8,
  loud: 1.25,
};

export function getSound(): SoundPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}") as Partial<SoundPrefs>;
    return {
      on: raw.on !== false,
      volume: raw.volume === "soft" || raw.volume === "loud" ? raw.volume : "medium",
    };
  } catch {
    return { on: true, volume: "medium" };
  }
}

let prefs: SoundPrefs | null = null;
export function setSound(patch: Partial<SoundPrefs>): SoundPrefs {
  const next = { ...getSound(), ...patch };
  prefs = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {}
  if (master && ctx) master.gain.setTargetAtTime(LEVEL[next.volume] * 0.32, ctx.currentTime, 0.02);
  return next;
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const nav = navigator as Navigator & {
    userActivation?: { hasBeenActive: boolean };
    audioSession?: { type: string };
  };
  if (nav.userActivation && !nav.userActivation.hasBeenActive) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    try {
      if (nav.audioSession) nav.audioSession.type = "ambient";
    } catch {}
    ctx = new AC({ latencyHint: "interactive" });
    master = ctx.createGain();
    master.gain.value = LEVEL[(prefs ??= getSound()).volume] * 0.32;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    master.connect(comp).connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  return ctx;
}

function noise(c: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  noiseBuf = c.createBuffer(1, Math.floor(c.sampleRate * 0.4), c.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

type Voice = { stop: (at?: number) => void };

function tone(
  c: AudioContext,
  out: AudioNode,
  o: {
    f: number;
    at?: number;
    dur: number;
    gain: number;
    type?: OscillatorType;
    glide?: number;
    attack?: number;
  },
): Voice {
  const t = c.currentTime + (o.at ?? 0);
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = o.type ?? "sine";
  osc.frequency.setValueAtTime(o.f, t);
  if (o.glide) osc.frequency.exponentialRampToValueAtTime(o.glide, t + o.dur);
  const a = o.attack ?? 0.004;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  osc.connect(g).connect(out);
  osc.start(t);
  osc.stop(t + o.dur + 0.02);
  return {
    stop: (at = c.currentTime) => {
      g.gain.cancelScheduledValues(at);
      g.gain.setTargetAtTime(0.0001, at, 0.008);
    },
  };
}

function hiss(
  c: AudioContext,
  out: AudioNode,
  o: {
    at?: number;
    dur: number;
    gain: number;
    from: number;
    to: number;
    q?: number;
  },
): Voice {
  const t = c.currentTime + (o.at ?? 0);
  const src = c.createBufferSource();
  src.buffer = noise(c);
  const bp = c.createBiquadFilter();
  bp.type = "bandpass";
  bp.Q.value = o.q ?? 1.2;
  bp.frequency.setValueAtTime(o.from, t);
  bp.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain, t + o.dur * 0.35);
  g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
  src.connect(bp).connect(g).connect(out);
  src.start(t);
  src.stop(t + o.dur + 0.02);
  return {
    stop: (at = c.currentTime) => {
      g.gain.cancelScheduledValues(at);
      g.gain.setTargetAtTime(0.0001, at, 0.008);
    },
  };
}

function glass(c: AudioContext, out: AudioNode, o: { f: number; at?: number; dur: number; gain: number }): Voice[] {
  return [
    tone(c, out, { f: o.f, at: o.at, dur: o.dur, gain: o.gain, attack: 0.002 }),
    tone(c, out, { f: o.f * 2.76, at: o.at, dur: o.dur * 0.45, gain: o.gain * 0.18, attack: 0.001 }),
    tone(c, out, { f: o.f * 5.4, at: o.at, dur: o.dur * 0.2, gain: o.gain * 0.06, attack: 0.001 }),
  ];
}

function tick(c: AudioContext, out: AudioNode, o: { f: number; at?: number; gain: number }): Voice[] {
  return [
    tone(c, out, { f: o.f, glide: o.f * 0.7, at: o.at, dur: 0.018, gain: o.gain, type: "triangle", attack: 0.0008 }),
    hiss(c, out, { at: o.at, dur: 0.01, gain: o.gain * 0.25, from: o.f * 2.4, to: o.f * 1.8, q: 1.4 }),
  ];
}

const KIT: Record<SoundName, (c: AudioContext, o: AudioNode) => Voice[]> = {
  tap: (c, o) => tick(c, o, { f: 1900, gain: 0.16 }),
  nav: (c, o) => [
    hiss(c, o, { dur: 0.012, gain: 0.07, from: 4200, to: 3000, q: 1.6 }),
    tone(c, o, { f: 1500, glide: 1100, dur: 0.014, gain: 0.09, type: "triangle", attack: 0.0008 }),
  ],
  toggleOn: (c, o) => [...tick(c, o, { f: 1500, gain: 0.15 }), ...tick(c, o, { f: 2100, at: 0.045, gain: 0.13 })],
  toggleOff: (c, o) => [...tick(c, o, { f: 1900, gain: 0.13 }), ...tick(c, o, { f: 1300, at: 0.045, gain: 0.12 })],
  open: (c, o) => [
    hiss(c, o, { dur: 0.18, gain: 0.045, from: 360, to: 1700, q: 0.7 }),
    tone(c, o, { f: 300, glide: 460, dur: 0.12, gain: 0.025, attack: 0.02 }),
  ],
  close: (c, o) => [hiss(c, o, { dur: 0.14, gain: 0.04, from: 1500, to: 380, q: 0.7 })],
  success: (c, o) => [...glass(c, o, { f: 1318.5, dur: 0.26, gain: 0.2 }), ...glass(c, o, { f: 1975.5, at: 0.085, dur: 0.42, gain: 0.2 })],
  money: (c, o) => [
    hiss(c, o, { dur: 0.035, gain: 0.12, from: 6000, to: 4200, q: 1.8 }),
    tone(c, o, { f: 1975.5, dur: 0.09, gain: 0.1, type: "triangle", attack: 0.001 }),
    ...glass(c, o, { f: 2637, at: 0.05, dur: 0.38, gain: 0.24 }),
    tone(c, o, { f: 3951, at: 0.05, dur: 0.26, gain: 0.08 }),
  ],
  warn: (c, o) => [tone(c, o, { f: 440, dur: 0.11, gain: 0.18, type: "triangle" }), tone(c, o, { f: 330, at: 0.1, dur: 0.18, gain: 0.18, type: "triangle" })],
  notify: (c, o) => [...glass(c, o, { f: 1568, dur: 0.24, gain: 0.16 }), ...glass(c, o, { f: 2349.3, at: 0.075, dur: 0.34, gain: 0.13 })],
};

let lastTap: { at: number; voices: Voice[] } | null = null;
const lastPlayed = new Map<SoundName, number>();

export function play(name: SoundName) {
  try {
    if (!(prefs ??= getSound()).on || document.hidden) return;
    const now = performance.now();
    if (now - (lastPlayed.get(name) ?? -1e9) < 45) return;
    const c = audio();
    if (!c || !master) return;
    lastPlayed.set(name, now);
    if (name !== "tap" && lastTap && now - lastTap.at < 60) lastTap.voices.forEach((v) => v.stop());
    const voices = KIT[name](c, master);
    if (name === "tap") lastTap = { at: now, voices };
  } catch {}
}

let press: { x: number; y: number } | undefined;
export const lastPress = () => press;

export function initSounds() {
  if (typeof document === "undefined") return;
  document.addEventListener(
    "pointerdown",
    (e) => {
      press = { x: e.clientX, y: e.clientY };
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    "click",
    (e) => {
      const el = (e.target as Element | null)?.closest?.("button, a[href], [role=button], summary");
      if (!el || (el as HTMLButtonElement).disabled) return;
      if (el.closest('.tab, .seg, .toggle-row, [data-sound="off"]')) return;
      play("tap");
    },
    { capture: true, passive: true },
  );
}
