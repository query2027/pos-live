import { api, apiStream } from "./api";
const TARGET_BYTES = 450_000;
const STEPS: [max: number, quality: number][] = [
  [1600, 0.76],
  [1280, 0.7],
  [1024, 0.6],
  [800, 0.55],
];

export async function compressImage(file: File, max = 1600): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    let best: Blob | null = null;
    for (const [limit, quality] of STEPS) {
      const scale = Math.min(1, Math.min(max, limit) / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale),
        h = Math.round(bmp.height * scale);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvas.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (blob && (!best || blob.size < best.size)) best = blob;
      if (blob && blob.size <= TARGET_BYTES) break;
    }
    bmp.close();
    return best ?? file;
  } catch {
    return file;
  }
}

interface Uploaded {
  key: string;
  url: string;
}

export async function uploadPhoto(file: File): Promise<Uploaded> {
  const blob = await compressImage(file);
  const type = blob.type || file.type || "image/jpeg";
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const form = new FormData();
  form.append("file", blob instanceof File ? blob : new File([blob], `photo.${ext}`, { type }));
  return api<Uploaded>("/api/photos", { form, timeoutMs: 120_000 });
}

const SCAN_LONG = 1280;
const SCAN_SHORT = 720;
const SCAN_MAX_LONG = 2200;
const SCAN_TARGET = 380_000;

async function compressForScan(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    const long = Math.max(bmp.width, bmp.height);
    const short = Math.min(bmp.width, bmp.height);
    const scale = Math.min(1, Math.max(SCAN_LONG / long, Math.min(SCAN_SHORT / short, SCAN_MAX_LONG / long)));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    let best: Blob | null = null;
    for (const quality of [0.8, 0.7, 0.6, 0.5]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
      if (blob && (!best || blob.size < best.size)) best = blob;
      if (blob && blob.size <= SCAN_TARGET) break;
    }
    return best ?? file;
  } catch {
    return file;
  }
}

export async function scanUpload<T>(path: string, file: File, onPartial?: (partial: Partial<T>) => void): Promise<T> {
  const blob = await compressForScan(file);
  const type = blob.type || file.type || "image/jpeg";
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const form = new FormData();
  form.append("file", blob instanceof File ? blob : new File([blob], `scan.${ext}`, { type }));
  return onPartial ? apiStream<T>(path, { form }, (p) => onPartial(p as Partial<T>)) : api<T>(path, { form });
}
