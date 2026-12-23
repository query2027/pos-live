import { useSyncExternalStore } from "react";
import { api, ApiError, invalidate } from "../api";
import { tr } from "../i18n";
import { compressImage, uploadPhoto } from "../photo";

export type OutboxKind = "meter" | "request" | "expense" | "tenant" | "comment" | "requestUpdate";
export type OutboxState = "queued" | "syncing" | "failed" | "attention";

export interface OutboxEntry {
  key: string;
  uid: string;
  kind: OutboxKind;
  path: string;
  body: Record<string, unknown>;
  photos: Blob[];
  photoKeys: string[];
  title: string;
  detail: string;
  createdAt: number;
  attempts: number;
  nextAt: number;
  state: OutboxState;
  error: string;
  code?: string;
}

const PATHS: Record<Exclude<OutboxKind, "comment" | "requestUpdate">, string> = {
  meter: "/api/meters",
  request: "/api/requests",
  expense: "/api/expenses",
  tenant: "/api/tenants",
};
export const commentPath = (id: number | string) => `/api/requests/${id}/comments`;
export const requestUpdatePath = (id: number | string) => `/api/requests/${id}/update`;
const REFRESH: Record<OutboxKind, string[]> = {
  meter: ["/api/meters", "/api/automations", "/api/ledger", "/api/dashboard"],
  request: ["/api/requests", "/api/dashboard", "/api/tenants"],
  expense: ["/api/expenses", "/api/dashboard"],
  tenant: [
    "/api/tenants",
    "/api/workspace",
    "/api/charges",
    "/api/ledger",
    "/api/dashboard",
    "/api/receipts",
    "/api/reports",
    "/api/automations",
    "/api/reminders",
    "/api/tenancies",
  ],
  comment: ["/api/requests"],
  requestUpdate: ["/api/requests", "/api/dashboard"],
};

function pathFor(input: { kind: OutboxKind; path?: string }): string {
  if (input.kind === "comment") {
    const ok = !!input.path && /^\/api\/requests\/\d+\/comments$/.test(input.path);
    if (!ok) throw new Error("outbox: a comment needs its request's path");
    return input.path as string;
  }
  if (input.kind === "requestUpdate") {
    const ok = !!input.path && /^\/api\/requests\/\d+\/update$/.test(input.path);
    if (!ok) throw new Error("outbox: a request update needs its request's path");
    return input.path as string;
  }
  return PATHS[input.kind];
}

const DB_NAME = "pos-outbox";
const DB_VERSION = 1;
const STORE = "entries";
const META = "meta";
const SYNC_TAG = "pos-outbox";
const PERIODIC_TAG = "pos-outbox-retry";
const SEND_TIMEOUT_MS = 20_000;
const LOCK = "pos-outbox-sync";
const CHANNEL = "pos-outbox";

let dbp: Promise<IDBDatabase | null> | null = null;
const memory = new Map<string, OutboxEntry>();

function openDb(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "key" });
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "id" });
      };
      req.onsuccess = () => {
        req.result.onversionchange = () => {
          req.result.close();
          dbp = null;
        };
        resolve(req.result);
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbp;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T> | undefined): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        if (!db) return resolve(undefined);
        const t = db.transaction(store, mode);
        const r = run(t.objectStore(store));
        t.oncomplete = () => resolve(r ? r.result : undefined);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

async function dbAll(): Promise<OutboxEntry[]> {
  const db = await openDb();
  if (!db) return [...memory.values()];
  return (await tx<OutboxEntry[]>(STORE, "readonly", (s) => s.getAll() as IDBRequest<OutboxEntry[]>)) ?? [];
}
async function dbPut(e: OutboxEntry) {
  if (!(await openDb())) return void memory.set(e.key, e);
  await tx(STORE, "readwrite", (s) => s.put(e));
}
async function dbUpdate(e: OutboxEntry) {
  if (!(await openDb())) return void (memory.has(e.key) && memory.set(e.key, e));
  await tx(STORE, "readwrite", (s) => {
    const cur = s.get(e.key);
    cur.onsuccess = () => {
      if (cur.result) s.put(e);
    };
    return undefined;
  });
}
async function dbDelete(key: string) {
  if (!(await openDb())) return void memory.delete(key);
  await tx(STORE, "readwrite", (s) => s.delete(key));
}

async function writeSession(id: string | null) {
  if (!(await openDb())) return;
  const session = {
    id: "session",
    uid: id,
    text: {
      title: "pOS",
      sentOne: tr("Your saved entry was sent"),
      sentMany: tr("{n} saved entries were sent"),
      attention: tr("{n} need your attention"),
    },
  };
  try {
    if (id) await tx(META, "readwrite", (s) => s.put(session));
    else await tx(META, "readwrite", (s) => s.delete("session"));
  } catch (err) {
    console.error("outbox: couldn't save the session", err);
  }
}

let uid: string | null = null;
let entries: OutboxEntry[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function setEntries(next: OutboxEntry[]) {
  entries = next.sort((a, b) => a.createdAt - b.createdAt);
  emit();
}

export function useOutbox(): OutboxEntry[] {
  return useSyncExternalStore(
    subscribe,
    () => entries,
    () => entries,
  );
}

async function save(key: string, patch: Partial<OutboxEntry>) {
  const cur = entries.find((e) => e.key === key);
  if (!cur) return;
  const next = { ...cur, ...patch };
  setEntries(entries.map((e) => (e.key === key ? next : e)));
  await dbUpdate(next).catch((err) => console.error("outbox: couldn't save", err));
}

async function reloadFromDb(me: string, underLock: boolean) {
  if (!(await openDb())) return;
  const all = await dbAll().catch(() => null);
  if (!all || uid !== me) return;
  setEntries(all.filter((e) => e.uid === me).map((e) => (underLock && e.state === "syncing" ? { ...e, state: "queued" as const } : e)));
}

type SyncRegistration = ServiceWorkerRegistration & {
  sync?: { register(tag: string): Promise<void> };
  periodicSync?: {
    register(tag: string, options: { minInterval: number }): Promise<void>;
    unregister(tag: string): Promise<void>;
  };
};

export const backgroundSyncSupported = typeof window !== "undefined" && "serviceWorker" in navigator && "SyncManager" in window;

let swReady: Promise<SyncRegistration> | null = null;
let periodic: "on" | "off" | "unknown" = "unknown";

function syncInBackground() {
  if (!backgroundSyncSupported || !uid) return;
  const pending = entries.some((e) => e.state !== "attention");
  if (!pending && periodic === "off") return;
  swReady ??= navigator.serviceWorker.ready as Promise<SyncRegistration>;
  void swReady.then(async (reg) => {
    try {
      if (pending) {
        await reg.sync?.register(SYNC_TAG);
        if (periodic !== "on" && reg.periodicSync) {
          periodic = "on";
          await reg.periodicSync.register(PERIODIC_TAG, {
            minInterval: 6 * 60 * 60_000,
          });
        }
      } else if (periodic !== "off") {
        periodic = "off";
        await reg.periodicSync?.unregister(PERIODIC_TAG);
      }
    } catch {}
  });
}

let channel: BroadcastChannel | null = null;

function announce(sent = 0) {
  try {
    channel?.postMessage({ type: "changed", sent, from: "tab" });
  } catch {}
}

function onChannel(ev: MessageEvent) {
  const d = ev.data as { type?: string; sent?: number; from?: string } | null;
  if (d?.type !== "changed" || !uid) return;
  if (running) {
    again = true;
    return;
  }
  const me = uid;
  void reloadFromDb(me, false).then(() => {
    if (uid !== me) return;
    if (d.sent) {
      invalidate(...new Set(Object.values(REFRESH).flat()));
      if (d.from === "sw") for (const l of sentListeners) l(d.sent);
    }
    schedule();
  });
}

async function withLock(fn: () => Promise<number>): Promise<number> {
  return typeof navigator !== "undefined" && navigator.locks ? await navigator.locks.request(LOCK, fn) : fn();
}

const retryable = (e: ApiError) => e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500;
const backoff = (attempts: number) => Math.min(10 * 60_000, 5_000 * 2 ** Math.max(0, attempts - 1));

const newClientKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;

function withPhotos(kind: OutboxKind, body: Record<string, unknown>, keys: string[]) {
  if (!keys.length) return body;
  if (kind === "request") {
    const had = Array.isArray(body.photoKeys) ? (body.photoKeys as string[]) : [];
    return { ...body, photoKeys: [...had, ...keys].slice(0, 6) };
  }
  if ((kind === "meter" || kind === "comment") && !body.photoKey) return { ...body, photoKey: keys[0] };
  return body;
}

let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function schedule() {
  clearTimeout(timer);
  timer = undefined;
  const waits = entries.filter((e) => e.state === "failed" || e.state === "queued").map((e) => e.nextAt);
  if (!uid || !waits.length) return;
  const wait = Math.max(1_000, Math.min(...waits) - Date.now());
  timer = setTimeout(() => void syncOutbox(), wait);
}

async function sendOne(e: OutboxEntry): Promise<"sent" | "stop" | "next"> {
  await save(e.key, { state: "syncing", error: "" });
  try {
    let photoKeys = e.photoKeys;
    const left = [...e.photos];
    while (left.length) {
      const blob = left[0];
      try {
        const type = blob.type || "image/jpeg";
        const up = await uploadPhoto(
          new File([blob], type === "image/png" ? "photo.png" : "photo.jpg", {
            type,
          }),
        );
        photoKeys = [...photoKeys, up.key];
      } catch (err) {
        if (!(err instanceof ApiError) || retryable(err) || err.status === 401) throw err;
      }
      left.shift();
      await save(e.key, { photos: [...left], photoKeys });
    }
    await api(e.path, {
      body: { ...withPhotos(e.kind, e.body, photoKeys), clientKey: e.key },
      timeoutMs: SEND_TIMEOUT_MS,
    });
    entries = entries.filter((x) => x.key !== e.key);
    emit();
    await dbDelete(e.key).catch((err) => console.error("outbox: couldn't remove", err));
    invalidate(...(REFRESH[e.kind] ?? []));
    return "sent";
  } catch (err) {
    const ae = err instanceof ApiError ? err : new ApiError("Something went wrong.", 0);
    if (ae.status === 401) {
      await save(e.key, {
        state: "failed",
        nextAt: Date.now() + backoff(e.attempts + 1),
        error: "Sign in again to send this.",
      });
      return "stop";
    }
    if (retryable(ae)) {
      const attempts = e.attempts + 1;
      await save(e.key, {
        state: "failed",
        attempts,
        nextAt: Date.now() + backoff(attempts),
        error: ae.message,
      });
      return ae.status === 0 ? "stop" : "next";
    }
    await save(e.key, {
      state: "attention",
      error: ae.message,
      code: ae.code,
      attempts: e.attempts + 1,
    });
    return "next";
  }
}

async function syncOutbox(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  if (!uid) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    syncInBackground();
    return;
  }
  running = true;
  let sent = 0;
  try {
    const me = uid;
    sent = await withLock(async () => {
      await reloadFromDb(me, true);
      let n = 0;
      const due = entries.filter((e) => e.state !== "attention" && e.nextAt <= Date.now());
      for (const e of due) {
        if (uid !== me) break;
        const r = await sendOne(e);
        if (r === "sent") n++;
        if (r === "stop") break;
      }
      return n;
    });
  } catch (err) {
    console.error("outbox: sync failed", err);
  } finally {
    running = false;
    if (sent) {
      for (const l of sentListeners) l(sent);
      announce(sent);
    }
    if (again) {
      again = false;
      void syncOutbox();
    } else {
      schedule();
      const away = document.visibilityState === "hidden" || !navigator.onLine;
      if (away || !entries.some((e) => e.state !== "attention")) syncInBackground();
    }
  }
}

const sentListeners = new Set<(n: number) => void>();
export function onOutboxSent(l: (n: number) => void) {
  sentListeners.add(l);
  return () => sentListeners.delete(l);
}

const kick = () => void syncOutbox();
const onOnline = () => void retryAll();
const onVisible = () => {
  if (document.visibilityState === "visible") kick();
  else {
    if (uid) void writeSession(uid);
    syncInBackground();
  }
};
const onPageShow = (e: PageTransitionEvent) => {
  if (e.persisted) kick();
};

export async function startOutbox(userId: string) {
  if (uid === userId) return;
  uid = userId;
  void writeSession(userId);
  const all = await dbAll().catch(() => [] as OutboxEntry[]);
  if (uid !== userId) return;
  setEntries(all.filter((e) => e.uid === userId).map((e) => (e.state === "syncing" ? { ...e, state: "queued" as const } : e)));
  addEventListener("online", onOnline);
  addEventListener("pageshow", onPageShow);
  document.addEventListener("visibilitychange", onVisible);
  if (typeof BroadcastChannel !== "undefined" && !channel) {
    channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = onChannel;
  }
  kick();
}

export function stopOutbox(forget = true) {
  uid = null;
  clearTimeout(timer);
  timer = undefined;
  removeEventListener("online", onOnline);
  removeEventListener("pageshow", onPageShow);
  document.removeEventListener("visibilitychange", onVisible);
  channel?.close();
  channel = null;
  if (forget) void writeSession(null);
  setEntries([]);
}

interface QueueInput {
  kind: OutboxKind;
  path?: string;
  body: Record<string, unknown>;
  title: string;
  detail: string;
  photos?: (Blob | File)[];
  key?: string;
}

async function enqueue(input: QueueInput): Promise<OutboxEntry> {
  if (!uid) throw new ApiError("Sign in again to save this.", 401);
  const photos = await Promise.all((input.photos ?? []).map((p) => (p instanceof File ? compressImage(p).catch(() => p) : Promise.resolve(p))));
  const e: OutboxEntry = {
    key: input.key ?? newClientKey(),
    uid,
    kind: input.kind,
    path: pathFor(input),
    body: input.body,
    photos,
    photoKeys: [],
    title: input.title,
    detail: input.detail,
    createdAt: Date.now(),
    attempts: 0,
    nextAt: Date.now() + 2_000,
    state: "queued",
    error: "",
  };
  await dbPut(e);
  setEntries([...entries, e]);
  schedule();
  announce();
  syncInBackground();
  return e;
}

type SendResult<T> = { queued: false; data: T } | { queued: true };

export async function sendOrQueue<T>(input: QueueInput): Promise<SendResult<T>> {
  const key = input.key ?? newClientKey();
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (!offline && !input.photos?.length) {
    try {
      return {
        queued: false,
        data: await api<T>(pathFor(input), {
          body: { ...input.body, clientKey: key },
          timeoutMs: SEND_TIMEOUT_MS,
        }),
      };
    } catch (e) {
      if (!(e instanceof ApiError) || !retryable(e)) throw e;
    }
  }
  await enqueue({ ...input, key });
  return { queued: true };
}

export async function retryEntry(key: string, bodyPatch?: Record<string, unknown>) {
  const cur = entries.find((e) => e.key === key);
  if (!cur) return;
  await save(key, {
    state: "queued",
    nextAt: 0,
    error: "",
    code: undefined,
    body: bodyPatch ? { ...cur.body, ...bodyPatch } : cur.body,
  });
  await syncOutbox();
}

export async function discardEntry(key: string) {
  entries = entries.filter((e) => e.key !== key);
  emit();
  await dbDelete(key);
  schedule();
  announce();
  syncInBackground();
}

export async function retryAll() {
  const keys = entries.filter((e) => e.state === "failed" || e.state === "queued").map((e) => e.key);
  for (const key of keys) await save(key, { nextAt: 0 });
  await syncOutbox();
}
