import { api, invalidateAll, onApiWrite } from "../api";

const FAST_MS = 8_000;
const SLOW_MS = 30_000;
const IDLE_AFTER_MS = 2 * 60_000;

let version: number | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let running = false;
let lastChange = Date.now();
let channel: BroadcastChannel | null = null;
let ownWriteAt = 0;
const OWN_ECHO_MS = 6_000;

function changed(fromHere: boolean) {
  lastChange = Date.now();
  invalidateAll();
  if (fromHere) channel?.postMessage({ v: version });
}

async function tick() {
  timer = undefined;
  if (!running) return;
  if (document.visibilityState === "visible" && navigator.onLine !== false) {
    try {
      const r = await api<{ v: number }>("/api/sync");
      if (version !== null && r.v !== version) {
        const echo = Date.now() - ownWriteAt < OWN_ECHO_MS && r.v - version === 1;
        version = r.v;
        if (echo) {
          lastChange = Date.now();
          channel?.postMessage({ v: version });
        } else changed(true);
      } else version = r.v;
    } catch {}
  }
  schedule();
}

function schedule(ms?: number) {
  if (!running) return;
  clearTimeout(timer);
  const idle = Date.now() - lastChange > IDLE_AFTER_MS;
  timer = setTimeout(tick, ms ?? (idle ? SLOW_MS : FAST_MS));
}

const onVisible = () => {
  if (document.visibilityState === "visible") schedule(300);
};
const onOnline = () => schedule(300);

export function startLiveSync() {
  if (running || typeof document === "undefined") return;
  running = true;
  version = null;
  lastChange = Date.now();
  document.addEventListener("visibilitychange", onVisible);
  addEventListener("online", onOnline);
  onApiWrite(nudgeLiveSync);
  try {
    channel = new BroadcastChannel("pos-live");
    channel.onmessage = (e: MessageEvent<{ v: number }>) => {
      if (typeof e.data?.v === "number" && e.data.v !== version) {
        version = e.data.v;
        changed(false);
      }
    };
  } catch {
    channel = null;
  }
  schedule(1_500);
}

export function stopLiveSync() {
  running = false;
  clearTimeout(timer);
  timer = undefined;
  version = null;
  onApiWrite(null);
  document.removeEventListener("visibilitychange", onVisible);
  removeEventListener("online", onOnline);
  channel?.close();
  channel = null;
}

function nudgeLiveSync() {
  ownWriteAt = Date.now();
  lastChange = Date.now();
  schedule(1_200);
}
