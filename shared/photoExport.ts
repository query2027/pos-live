export type PhotoGroup = "payment-proofs" | "requests" | "meters" | "people";

export interface PhotoExportItem {
  key: string;
  url: string;
  group: PhotoGroup;
  date: string;
  who: string;
  where: string;
  detail: string;
}

export interface PhotoExportManifest {
  items: PhotoExportItem[];
}

export const PHOTO_INDEX = "photo-index.json";

export interface PhotoIndex {
  app: "pOS";
  version: 1;
  photos: { key: string; file: string }[];
}

const EXT = /\.(jpg|png|webp)$/;

export const pathPart = (text: string, max = 40) =>
  Array.from(
    text
      .normalize("NFC")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, ""),
  )
    .slice(0, max)
    .join("")
    .replace(/-+$/, "");

export function photoPath(p: PhotoExportItem): string {
  const ext = EXT.exec(p.key)?.[1] ?? "jpg";
  const name = [p.date, pathPart(p.where), pathPart(p.who), pathPart(p.detail)].filter(Boolean).join("_") || "photo";
  return `photos/${p.group}/${name}.${ext}`;
}
