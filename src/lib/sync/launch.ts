export interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const browserStore: Store = {
  getItem(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch {}
  },
  removeItem(key) {
    try {
      localStorage.removeItem(key);
    } catch {}
  },
};

const ME_KEY = "pos.launch.me.v1";
const DATA_KEY = "pos.launch.data.v1";
const PERSIST_KEY = "pos.launch.persist.v1";
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const OLD_AFTER_MS = 60 * 60 * 1000;
export const PERSIST_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_CHARS = 400_000;

export const SNAPSHOT_KEYS: ReadonlySet<string> = new Set([
  "/api/dashboard",
  "/api/ledger",
  "/api/tenants",
  "/api/requests",
  "/api/workspace",
  "/api/tenant/home",
  "/api/reminders",
  "/api/meters",
  "/api/expenses",
  "/api/backup/status",
]);

const OPTIONAL_SNAPSHOT_KEYS: ReadonlySet<string> = new Set(["/api/meters", "/api/expenses"]);

interface Stamped<T> {
  at: number;
  uid: string;
  value: T;
}

function read<T>(store: Store, key: string, now: number): Stamped<T> | null {
  const raw = store.getItem(key);
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw) as Partial<Stamped<T>> | null;
    if (!rec || typeof rec.at !== "number" || typeof rec.uid !== "string" || rec.value == null) return null;
    if (now - rec.at > MAX_AGE_MS) return null;
    return rec as Stamped<T>;
  } catch {
    return null;
  }
}

export function readMe<T extends { user: { id: string } }>(store: Store, now = Date.now()): T | null {
  const rec = read<T>(store, ME_KEY, now);
  if (!rec || rec.value.user?.id !== rec.uid) return null;
  return rec.value;
}

export function writeMe<T extends { user: { id: string } }>(store: Store, me: T, now = Date.now()) {
  store.setItem(ME_KEY, JSON.stringify({ at: now, uid: me.user.id, value: me }));
}

interface Snapshot {
  data: Record<string, unknown>;
  times: Record<string, number>;
}

export function readSnapshot(store: Store, uid: string, now = Date.now()): Snapshot | null {
  const rec = read<Record<string, unknown>>(store, DATA_KEY, now);
  if (!rec || rec.uid !== uid || typeof rec.value !== "object") return null;
  const stored = (rec as { times?: unknown }).times;
  const times = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  const out: Snapshot = { data: {}, times: {} };
  for (const key of SNAPSHOT_KEYS) {
    if (rec.value[key] === undefined) continue;
    const t = typeof times[key] === "number" ? (times[key] as number) : rec.at;
    if (now - t > MAX_AGE_MS) continue;
    out.data[key] = rec.value[key];
    out.times[key] = Math.min(t, now);
  }
  return Object.keys(out.data).length ? out : null;
}

export function readData(store: Store, uid: string, now = Date.now()): Record<string, unknown> {
  return readSnapshot(store, uid, now)?.data ?? {};
}

export function isOld(at: number, now = Date.now()): boolean {
  return now - at > OLD_AFTER_MS;
}

export function writeData(store: Store, uid: string, data: Record<string, unknown>, now = Date.now(), times: Record<string, number> = {}): boolean {
  const value: Record<string, unknown> = {};
  const at: Record<string, number> = {};
  for (const key of SNAPSHOT_KEYS) {
    if (data[key] === undefined) continue;
    value[key] = data[key];
    at[key] = times[key] ?? now;
  }
  let json = JSON.stringify({ at: now, uid, value, times: at });
  if (json.length > MAX_CHARS) {
    for (const key of OPTIONAL_SNAPSHOT_KEYS) {
      delete value[key];
      delete at[key];
    }
    json = JSON.stringify({ at: now, uid, value, times: at });
  }
  if (json.length > MAX_CHARS) {
    store.removeItem(DATA_KEY);
    return false;
  }
  store.setItem(DATA_KEY, json);
  return true;
}

export function clearLaunch(store: Store) {
  store.removeItem(ME_KEY);
  store.removeItem(DATA_KEY);
}

export interface PersistApi {
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

export async function keepStorage(storage: PersistApi | undefined, store: Store, installed: boolean, now = Date.now()): Promise<boolean> {
  if (!storage?.persist) return false;
  try {
    if (await storage.persisted?.()) return true;
    const last = Number(store.getItem(PERSIST_KEY));
    if (!installed && last && now - last < PERSIST_RETRY_MS) return false;
    store.setItem(PERSIST_KEY, String(now));
    return (await storage.persist()) === true;
  } catch {
    return false;
  }
}

export function hasAuthParams(hash: string, search: string): boolean {
  return /[#?&](reset|access_token|refresh_token|code|error|error_description|type)=/.test(`${hash}${search}`);
}
