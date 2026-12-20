import { eq, inArray, sql } from "drizzle-orm";
import { db, photoData } from "../db/index.ts";
import { ensureBucket, storageConfigured, storageGet, storagePut, storageRemove } from "./supabase.ts";
import { detectImageMime } from "./util.ts";

let bucketReady: Promise<void> | null = null;

export const MAX_PHOTO_BYTES = 1_200_000;

type Base64Native = {
  fromBase64?: (s: string) => Uint8Array;
};
type Base64Proto = { toBase64?: () => string };

export function toBase64(bytes: Uint8Array): string {
  const native = (bytes as unknown as Base64Proto).toBase64;
  if (typeof native === "function") return native.call(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

function fromBase64(text: string): Uint8Array {
  const native = (Uint8Array as unknown as Base64Native).fromBase64;
  if (typeof native === "function") return native.call(Uint8Array, text);
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function putPhoto(key: string, bytes: ArrayBuffer): Promise<void> {
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new Error("photo too large");
  if (storageConfigured()) {
    const type = detectImageMime(bytes) ?? "application/octet-stream";
    try {
      await storagePut(key, bytes, type);
    } catch (e) {
      bucketReady ??= ensureBucket().catch((err) => {
        bucketReady = null;
        throw err;
      });
      await bucketReady;
      await storagePut(key, bytes, type).catch(() => {
        throw e;
      });
    }
    return;
  }
  const data = toBase64(new Uint8Array(bytes));
  await db
    .insert(photoData)
    .values({ key, data, size: bytes.byteLength, createdAt: new Date() })
    .onConflictDoUpdate({
      target: photoData.key,
      set: {
        data,
        size: bytes.byteLength,
        createdAt: sql`excluded.created_at`,
      },
    });
}

export async function getPhoto(key: string): Promise<ArrayBuffer | null> {
  if (storageConfigured()) {
    const stored = await storageGet(key);
    if (stored) return stored;
  }
  const [row] = await db.select({ data: photoData.data }).from(photoData).where(eq(photoData.key, key));
  if (!row) return null;
  const bytes = fromBase64(row.data);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export async function deletePhotos(keys: string[]): Promise<void> {
  if (!keys.length) return;
  for (let i = 0; i < keys.length; i += 500) await db.delete(photoData).where(inArray(photoData.key, keys.slice(i, i + 500)));
  if (storageConfigured()) await storageRemove(keys);
}
