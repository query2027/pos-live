import { api, ApiError } from "../api";
import { PHOTO_INDEX, type PhotoIndex } from "../../../shared/photoExport";
import type { BundleProgress } from "./bundle";
import type { ZipFile } from "./zip";

export type PhotoFiles = Map<string, string>;

const MAX_INDEX_BYTES = 8 * 1024 * 1024;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const AT_ONCE = 3;
const REFUSED = new Set([400, 413, 415]);
const GIVE_UP_AFTER = 5;

export async function readPhotoIndex(zip: ZipFile): Promise<PhotoFiles | null> {
  const path = zip.find((p) => p === PHOTO_INDEX || p.endsWith(`/${PHOTO_INDEX}`));
  if (!path) return null;
  const folder = path.slice(0, -PHOTO_INDEX.length);
  const files: PhotoFiles = new Map();
  try {
    const blob = await zip.read(path, MAX_INDEX_BYTES);
    const index = blob && (JSON.parse(await blob.text()) as Partial<PhotoIndex> | null);
    if (index?.app !== "pOS" || !Array.isArray(index.photos)) return null;
    for (const p of index.photos) if (typeof p?.key === "string" && typeof p.file === "string") files.set(p.key, folder + p.file);
  } catch {
    return null;
  }
  return files.size ? files : null;
}

const typeOf = (key: string) => (key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");

async function photoFrom(zip: ZipFile, path: string | undefined, key: string): Promise<File | null> {
  if (!path) return null;
  try {
    const blob = await zip.read(path, MAX_PHOTO_BYTES);
    return blob && new File([await blob.arrayBuffer()], key, { type: typeOf(key) });
  } catch {
    return null;
  }
}

type Outcome = "added" | "gone" | "refused";

async function send(key: string, file: File, signal?: AbortSignal): Promise<Outcome> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const form = new FormData();
    form.append("file", file);
    try {
      const { added } = await api<{ added: boolean }>(`/api/restore/photos/${encodeURIComponent(key)}`, { form, timeoutMs: 120_000 });
      return added ? "added" : "gone";
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 404) return attempt ? "added" : "gone";
      if (REFUSED.has(status)) return "refused";
      if (attempt || (status > 400 && status < 500)) throw e;
      await new Promise((done) => setTimeout(done, 1500));
    }
  }
}

export async function sendPhotos(
  zip: ZipFile,
  files: PhotoFiles,
  { signal, onProgress }: { signal?: AbortSignal; onProgress?: (p: BundleProgress) => void } = {},
): Promise<{ added: number; missing: number }> {
  const { groups } = await api<{ groups: string[][] }>("/api/restore/photos", { timeoutMs: 60_000 });
  signal?.throwIfAborted();
  const total = groups.reduce((n, g) => n + g.length, 0);
  let next = 0;
  let done = 0;
  let added = 0;
  let missing = 0;
  let failed = false;
  let errorsInARow = 0;
  const place = async (key: string, file: File): Promise<Outcome> => {
    try {
      const result = await send(key, file, signal);
      errorsInARow = 0;
      return result;
    } catch (e) {
      const onePhoto = e instanceof ApiError && e.status >= 500 && e.status !== 503;
      if (!onePhoto || ++errorsInARow >= GIVE_UP_AFTER) throw e;
      return "refused";
    }
  };
  onProgress?.({ done, total });
  const worker = async () => {
    while (next < groups.length && !failed) {
      for (const key of groups[next++]) {
        if (failed) return;
        signal?.throwIfAborted();
        const file = await photoFrom(zip, files.get(key), key);
        const result: Outcome = file ? await place(key, file) : "refused";
        if (result === "added") added++;
        else if (result === "refused") missing++;
        done++;
        if (!signal?.aborted) onProgress?.({ done, total });
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, groups.length) }, () =>
      worker().catch((e: unknown) => {
        failed = true;
        throw e;
      }),
    ),
  );
  return { added, missing };
}
