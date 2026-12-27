import { useEffect, useSyncExternalStore, useCallback } from "react";
import { browserStore, clearLaunch, isOld, readSnapshot, SNAPSHOT_KEYS, writeData } from "./sync/launch";
import type { DocumentModel } from "../../shared/pdf/models";

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;
  constructor(message: string, status: number, code?: string, data?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

type Opts = { method?: string; body?: unknown; form?: FormData; timeoutMs?: number };

const READ_TIMEOUT_MS = 15_000;

async function raw(path: string, opts: Opts): Promise<Response> {
  const headers: Record<string, string> = { "x-pos-client": "1" };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(opts.body);
  }
  const method = opts.method ?? (body ? "POST" : "GET");
  const timeoutMs = opts.timeoutMs ?? (method === "GET" ? READ_TIMEOUT_MS : undefined);
  const signal =
    timeoutMs !== undefined && typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined;
  return fetch(path, {
    method,
    headers,
    body,
    credentials: "same-origin",
    signal,
  });
}

let writeHook: (() => void) | null = null;
export function onApiWrite(fn: (() => void) | null) {
  writeHook = fn;
}

let askPassword: (() => Promise<boolean>) | null = null;
let asking: Promise<boolean> | null = null;
export function onPasswordNeeded(fn: (() => Promise<boolean>) | null) {
  askPassword = fn;
}

async function passwordTyped(res: Response): Promise<boolean> {
  if (res.status !== 403 || !askPassword) return false;
  const d = (await res
    .clone()
    .json()
    .catch(() => null)) as { code?: unknown } | null;
  if (d?.code !== "password_needed") return false;
  asking ??= askPassword().finally(() => {
    asking = null;
  });
  return asking;
}

const unreachable = () => new ApiError(navigator.onLine ? "Couldn't reach pOS. Check your connection." : "You're offline.", 0);
const methodOf = (opts: Opts) => opts.method ?? (opts.body !== undefined || opts.form ? "POST" : "GET");

async function send(path: string, opts: Opts): Promise<Response> {
  try {
    return await raw(path, opts);
  } catch {
    throw unreachable();
  }
}

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  let res = await send(path, opts);
  if (await passwordTyped(res)) res = await send(path, opts);
  return reply<T>(res, methodOf(opts));
}

async function reply<T>(res: Response, method: string): Promise<T> {
  const rawText = await res.text().catch(() => "");
  let parsed: unknown = {};
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      if (res.ok) throw new ApiError("Couldn't reach pOS. Check your connection.", 502);
      if (res.status === 404) throw new ApiError("pOS isn't connected to its server yet.", 503, "backend_unavailable");
    }
  } else if (res.ok && res.status !== 204 && method === "GET") {
    throw new ApiError("Couldn't reach pOS. Check your connection.", 502);
  }
  if (!res.ok) {
    const d = parsed as { error?: string; code?: string } | null;
    throw new ApiError(d?.error ?? "Something went wrong.", res.status, d?.code, d && typeof d === "object" ? (d as Record<string, unknown>) : undefined);
  }
  if (method !== "GET") writeHook?.();
  return parsed as T;
}

export async function apiStream<T = unknown>(path: string, opts: Opts, onPartial: (partial: Record<string, unknown>) => void): Promise<T> {
  if (typeof TextDecoderStream === "undefined") return api<T>(path, opts);
  const method = methodOf(opts);
  let res: Response;
  try {
    res = await raw(`${path}${path.includes("?") ? "&" : "?"}stream=1`, opts);
  } catch {
    throw unreachable();
  }
  if (!res.ok || !res.body || !(res.headers.get("content-type") ?? "").includes("ndjson")) return reply<T>(res, method);
  let end: { done?: unknown; error?: unknown; status?: unknown } | null = null;
  const line = (l: string) => {
    if (!l.trim()) return;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(l) as Record<string, unknown>;
    } catch {
      return;
    }
    if (o.partial && typeof o.partial === "object") {
      try {
        onPartial(o.partial as Record<string, unknown>);
      } catch (e) {
        console.error(e);
      }
    } else if ("done" in o || "error" in o) end = o;
  };
  try {
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        line(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    line(buf);
  } catch {
    throw unreachable();
  }
  const out = end as { done?: unknown; error?: unknown; status?: unknown } | null;
  if (!out) throw unreachable();
  if ("error" in out && !("done" in out))
    throw new ApiError(typeof out.error === "string" ? out.error : "Something went wrong.", typeof out.status === "number" ? out.status : 500);
  if (method !== "GET") writeHook?.();
  return out.done as T;
}

interface Entry {
  data?: unknown;
  error?: ApiError;
  at: number;
  inflight?: Promise<void>;
  dirty?: boolean;
  fetchedAt?: number;
  restored?: boolean;
}
const cache = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
const STALE_MS = 20_000;
let epoch = 0;

function emit(key: string) {
  listeners.get(key)?.forEach((l) => l());
}

const freshListeners = new Set<() => void>();
function emitFresh() {
  freshListeners.forEach((l) => l());
}
function load(key: string) {
  const e = cache.get(key) ?? { at: 0 };
  if (e.inflight) return e.inflight;
  const mine = epoch;
  e.dirty = false;
  e.inflight = api(key)
    .then((d) => {
      if (mine === epoch) {
        e.data = d;
        e.error = undefined;
        e.at = Date.now();
        e.fetchedAt = e.at;
        e.restored = undefined;
      }
    })
    .catch((err: ApiError) => {
      if (mine === epoch) {
        e.error = err;
        e.at = Date.now();
      }
    })
    .finally(() => {
      e.inflight = undefined;
      if (mine !== epoch) return;
      const stale = !!e.dirty;
      if (stale) e.at = 0;
      cache.set(key, { ...e, dirty: false });
      emit(key);
      emitFresh();
      if (SNAPSHOT_KEYS.has(key)) scheduleSnapshot();
      if (stale && listeners.get(key)?.size) void load(key);
    });
  cache.set(key, e);
  if (e.restored) emitFresh();
  return e.inflight;
}

export function useApi<T>(key: string | null) {
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!key) return () => {};
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(cb);
      if (cache.get(key)?.restored) queueMicrotask(emitFresh);
      return () => {
        set!.delete(cb);
        if (cache.get(key)?.restored) queueMicrotask(emitFresh);
      };
    },
    [key],
  );
  const entry = useSyncExternalStore(subscribe, () => (key ? cache.get(key) : undefined));
  useEffect(() => {
    if (!key) return;
    const e = cache.get(key);
    if (!e || Date.now() - e.at > STALE_MS) load(key);
  }, [key]);
  const reload = useCallback(() => (key ? load(key) : Promise.resolve()), [key]);
  return {
    data: entry?.data as T | undefined,
    error: entry?.data === undefined ? entry?.error : undefined,
    refreshError: entry?.data !== undefined ? entry?.error : undefined,
    loading: !!key && entry?.data === undefined && !entry?.error,
    restored: !!key && !!entry?.restored && !entry?.error,
    reload,
  };
}

export function invalidate(...prefixes: string[]) {
  for (const key of cache.keys()) {
    if (prefixes.some((p) => key.startsWith(p))) {
      const e = cache.get(key)!;
      e.at = 0;
      if (e.inflight) e.dirty = true;
      else if (listeners.get(key)?.size) load(key);
    }
  }
}
export async function refresh(key: string): Promise<void> {
  await cache.get(key)?.inflight;
  await load(key);
}
export function invalidateAll() {
  invalidate("/");
}
export function refreshOnScreen(): Promise<void> {
  const pending: Promise<void>[] = [];
  for (const [key, e] of cache) {
    e.at = 0;
    if (!listeners.get(key)?.size) continue;
    if (e.inflight) {
      e.dirty = true;
      pending.push(e.inflight);
    } else pending.push(load(key) ?? Promise.resolve());
  }
  return Promise.all(pending).then(() => undefined);
}
export function clearCache() {
  cache.clear();
  epoch++;
  snapUser = null;
  clearTimeout(snapTimer);
  snapTimer = undefined;
  clearLaunch(browserStore);
  emitFresh();
}
export function prefetch(key: string) {
  const e = cache.get(key);
  if (!e || Date.now() - e.at > STALE_MS) load(key);
}

let snapUser: string | null = null;
let snapTimer: ReturnType<typeof setTimeout> | undefined;

function saveSnapshot() {
  snapTimer = undefined;
  if (!snapUser) return;
  const data: Record<string, unknown> = {};
  const times: Record<string, number> = {};
  for (const [key, e] of cache) {
    if (!SNAPSHOT_KEYS.has(key) || e.data === undefined) continue;
    data[key] = e.data;
    if (e.fetchedAt) times[key] = e.fetchedAt;
  }
  writeData(browserStore, snapUser, data, Date.now(), times);
}
function scheduleSnapshot() {
  if (snapUser && snapTimer === undefined) snapTimer = setTimeout(saveSnapshot, 500);
}
function flushSnapshot() {
  if (snapTimer === undefined) return;
  clearTimeout(snapTimer);
  saveSnapshot();
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSnapshot();
    else revalidateOnScreen(false);
  });
  addEventListener("pagehide", flushSnapshot);
  addEventListener("pageshow", (e) => {
    if (e.persisted) revalidateOnScreen(false);
  });
  addEventListener("online", () => revalidateOnScreen(true));
}

function revalidateOnScreen(all: boolean) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  for (const [key, e] of cache) {
    if (!listeners.get(key)?.size) continue;
    if (all || Date.now() - e.at > STALE_MS) void load(key);
  }
}

export function restoreSnapshot(uid: string) {
  snapUser = uid;
  const snap = readSnapshot(browserStore, uid);
  if (!snap) return;
  let added = false;
  for (const [key, data] of Object.entries(snap.data)) {
    if (cache.has(key)) continue;
    cache.set(key, { data, at: 0, fetchedAt: snap.times[key], restored: true });
    added = true;
  }
  if (added) emitFresh();
}

function oldestOnScreen(): number {
  let oldest = 0;
  const now = Date.now();
  for (const [key, e] of cache) {
    if (!e.restored || !e.fetchedAt || !listeners.get(key)?.size || !isOld(e.fetchedAt, now)) continue;
    if (!oldest || e.fetchedAt < oldest) oldest = e.fetchedAt;
  }
  return oldest;
}
function oldRefreshFailed(): boolean {
  let any = false;
  const now = Date.now();
  for (const [key, e] of cache) {
    if (!e.restored || !e.fetchedAt || !listeners.get(key)?.size || !isOld(e.fetchedAt, now)) continue;
    if (e.inflight || !e.error) return false;
    any = true;
  }
  return any;
}
const subscribeFresh = (cb: () => void) => {
  freshListeners.add(cb);
  return () => {
    freshListeners.delete(cb);
  };
};

export function useOldSnapshot(): { since: number; failed: boolean } | null {
  const since = useSyncExternalStore(subscribeFresh, oldestOnScreen, () => 0);
  const failed = useSyncExternalStore(subscribeFresh, oldRefreshFailed, () => false);
  return since ? { since, failed } : null;
}

export function warmApi() {
  fetch("/api/health", {
    credentials: "omit",
    cache: "no-store",
  }).catch(() => {});
}

async function fetchFile(path: string): Promise<Blob> {
  const model = await api<DocumentModel>(path);
  try {
    const { renderPdf } = await import("./share/pdf");
    return await renderPdf(model);
  } catch (e) {
    console.error("PDF drawing failed", e);
    throw new ApiError(navigator.onLine ? "Couldn't prepare the PDF. Try again." : "You're offline.", 0);
  }
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function sharePdf(path: string, filename: string, title: string): Promise<"shared" | "downloaded" | "cancelled"> {
  const blob = await fetchFile(path);
  const file = new File([blob], filename, { type: "application/pdf" });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  saveBlob(blob, filename);
  return "downloaded";
}

export async function downloadPdf(path: string, filename: string) {
  saveBlob(await fetchFile(path), filename);
}

export async function openPdf(path: string, filename: string, tab: Window | null): Promise<"opened" | "downloaded"> {
  let blob: Blob;
  try {
    blob = await fetchFile(path);
  } catch (e) {
    tab?.close();
    throw e;
  }
  if (!tab || tab.closed) {
    saveBlob(blob, filename);
    return "downloaded";
  }
  const url = URL.createObjectURL(blob);
  tab.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return "opened";
}
