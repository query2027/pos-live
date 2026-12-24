import { useMemo } from "react";
import { api, invalidate, useApi } from "./api";
import { useAuth } from "./auth";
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

export function usePersonPhoto(name: string): string | null {
  const data = usePhotos();
  return useMemo(() => (data ? (directoryOf(data).byName.get(personKey(name)) ?? null) : null), [data, name]);
}

export function useTenantPhoto(tenantId: number): { url: string | null; own: boolean } {
  const data = usePhotos();
  return (data && directoryOf(data).byTenant.get(tenantId)) || { url: null, own: false };
}

export function useMyPhoto(): string | null {
  return usePhotos()?.me ?? null;
}

const SIDE = 384;

export async function squarePhoto(file: File): Promise<Blob> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file);
  } catch {
    return file;
  }
  const edge = Math.min(bmp.width, bmp.height);
  const side = Math.min(SIDE, edge);
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext("2d");
  if (!ctx) return file;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, side, side);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, (bmp.width - edge) / 2, (bmp.height - edge) / 2, edge, edge, 0, 0, side, side);
  bmp.close();
  return (await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.86))) ?? file;
}

const pathFor = (tenantId?: number) => `/api/people/photo${tenantId === undefined ? "" : `?tenant=${tenantId}`}`;

export async function savePersonPhoto(file: File, tenantId?: number): Promise<void> {
  const blob = await squarePhoto(file);
  const form = new FormData();
  form.append("file", blob instanceof File ? blob : new File([blob], "profile.jpg", { type: "image/jpeg" }));
  await api(pathFor(tenantId), { form, timeoutMs: 60_000 });
  invalidate(KEY);
}

export async function removePersonPhoto(tenantId?: number): Promise<void> {
  await api(pathFor(tenantId), { method: "DELETE" });
  invalidate(KEY);
}
