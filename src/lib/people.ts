import { useMemo } from "react";
import { api, ApiError, invalidate, refresh, useApi } from "./api";
import { useAuth } from "./auth";
import { frameOf, type Crop } from "../../shared/crop";
import { personKey, type PeoplePhotos } from "../../shared/people";

const KEY = "/api/people/photos";

interface Directory {
  byName: Map<string, string>;
  byTenant: Map<number, { url: string; own: boolean }>;
}

const directories = new WeakMap<PeoplePhotos, Directory>();
function directoryOf(data: PeoplePhotos): Directory {
  let d = directories.get(data);
  if (!d) {
    d = { byName: new Map(), byTenant: new Map() };
    for (const p of data.people ?? []) {
      for (const n of p.names) d.byName.set(n, p.url);
      if (p.tenantId !== null) d.byTenant.set(p.tenantId, { url: p.url, own: p.own });
    }
    directories.set(data, d);
  }
  return d;
}

function usePhotos() {
  const { status } = useAuth();
  return useApi<PeoplePhotos>(status === "ready" ? KEY : null).data;
}

export function usePersonPhoto(name: string, tenantId?: number): string | null {
  const data = usePhotos();
  return useMemo(() => {
    if (!data) return null;
    const d = directoryOf(data);
    return (tenantId === undefined ? d.byName.get(personKey(name)) : d.byTenant.get(tenantId)?.url) ?? null;
  }, [data, name, tenantId]);
}

export function useTenantPhoto(tenantId: number): { url: string | null; own: boolean } {
  const data = usePhotos();
  return (data && directoryOf(data).byTenant.get(tenantId)) || { url: null, own: false };
}

export function useMyPhoto(): { url: string | null; own: boolean } {
  const data = usePhotos();
  return { url: data?.me ?? null, own: data?.meOwn ?? false };
}

export const seenPhotos = new Set<string>();

const RENEW_MS = 60_000;
let renewedAt = 0;
export function renewPhotoLinks() {
  if (navigator.onLine === false || Date.now() - renewedAt < RENEW_MS) return;
  renewedAt = Date.now();
  invalidate(KEY);
}

const OPEN_MAX = 2048;
const SAVE_SIDE = 512;
const SAVE_QUALITY = 0.84;

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file);
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function blank(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  return [canvas, ctx];
}

export async function openPhoto(file: File): Promise<HTMLCanvasElement> {
  try {
    const picture = await decode(file);
    const w = "naturalWidth" in picture ? picture.naturalWidth : picture.width;
    const h = "naturalHeight" in picture ? picture.naturalHeight : picture.height;
    if (!w || !h) throw new Error("empty picture");
    const scale = Math.min(1, OPEN_MAX / Math.max(w, h));
    const [canvas, ctx] = blank(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    if ("close" in picture) picture.close();
    return canvas;
  } catch {
    throw new ApiError("This photo can't be opened here. Choose a JPG, PNG or WebP photo.", 415);
  }
}

export function turnPhoto(photo: HTMLCanvasElement): HTMLCanvasElement {
  const [canvas, ctx] = blank(photo.height, photo.width);
  ctx.translate(photo.height, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(photo, 0, 0);
  return canvas;
}

export function drawCrop(ctx: CanvasRenderingContext2D, photo: HTMLCanvasElement, crop: Crop, side: number) {
  const f = frameOf(photo, crop);
  ctx.drawImage(photo, f.left, f.top, f.side, f.side, 0, 0, side, side);
}

async function cropToFile(photo: HTMLCanvasElement, crop: Crop): Promise<File> {
  const side = Math.max(1, Math.min(SAVE_SIDE, Math.round(frameOf(photo, crop).side)));
  const [canvas, ctx] = blank(side, side);
  drawCrop(ctx, photo, crop, side);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", SAVE_QUALITY));
  if (!blob) throw new Error("photo could not be encoded");
  return new File([blob], "profile.jpg", { type: "image/jpeg" });
}

const PRELOAD_MS = 6_000;
async function preload(url: string) {
  const img = new Image();
  img.src = url;
  const ready = await Promise.race([
    img.decode().then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((done) => setTimeout(() => done(false), PRELOAD_MS)),
  ]);
  if (ready) seenPhotos.add(url);
}

const pathFor = (tenantId?: number) => `/api/people/photo${tenantId === undefined ? "" : `?tenant=${tenantId}`}`;

export async function savePersonPhoto(photo: HTMLCanvasElement, crop: Crop, tenantId?: number): Promise<void> {
  const form = new FormData();
  form.append("file", await cropToFile(photo, crop));
  const { url } = await api<{ url: string }>(pathFor(tenantId), { form, timeoutMs: 60_000 });
  await preload(url);
  await refresh(KEY);
}

export async function removePersonPhoto(tenantId?: number): Promise<void> {
  await api(pathFor(tenantId), { method: "DELETE" });
  await refresh(KEY);
}
