import { api } from "../api";
import { PHOTO_INDEX, photoPath, type PhotoExportItem, type PhotoExportManifest, type PhotoIndex } from "../../../shared/photoExport";
import { buildCsv, EXPORTS, toCsv, type BackupDoc } from "./export";
import { ZipBuilder } from "./zip";

export interface BundleProgress {
  done: number;
  total: number;
}
export interface Bundle {
  file: File;
  sheets: number;
  photos: number;
  missing: number;
}
interface Options {
  onProgress?: (p: BundleProgress) => void;
  signal?: AbortSignal;
}

const AT_ONCE = 5;

async function photoBytes(url: string, signal?: AbortSignal): Promise<ArrayBuffer | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { credentials: "same-origin", signal });
      if (res.ok) return await res.arrayBuffer();
      if (res.status === 404 || res.status === 403) return null;
    } catch {
      signal?.throwIfAborted();
    }
  }
  return null;
}

async function addPhotos(zip: ZipBuilder, { onProgress, signal }: Options): Promise<{ photos: number; missing: number }> {
  const { items } = await api<PhotoExportManifest>("/api/export/photos", { timeoutMs: 60_000 });
  signal?.throwIfAborted();
  const saved = new Map<PhotoExportItem, string>();
  let next = 0;
  let done = 0;
  onProgress?.({ done, total: items.length });
  const worker = async () => {
    while (next < items.length) {
      signal?.throwIfAborted();
      const item = items[next++];
      const bytes = await photoBytes(item.url, signal);
      if (bytes) saved.set(item, zip.add(photoPath(item), bytes));
      onProgress?.({ done: ++done, total: items.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, items.length) }, worker));
  if (items.length)
    zip.add(
      "photos/photo-list.csv",
      toCsv(
        ["File", "Type", "Date", "Person", "Property & unit", "Details"],
        items.map((p) => [saved.get(p) ?? "Not available", p.group, p.date, p.who, p.where, p.detail]),
      ),
    );
  if (saved.size) {
    const index: PhotoIndex = { app: "pOS", version: 1, photos: [...saved].map(([p, path]) => ({ key: p.key, file: path.slice("photos/".length) })) };
    zip.add(`photos/${PHOTO_INDEX}`, JSON.stringify(index));
  }
  return { photos: saved.size, missing: items.length - saved.size };
}

function addSheets(zip: ZipBuilder, doc: BackupDoc): number {
  const used = EXPORTS.filter((x) => x.count(doc) > 0);
  for (const x of used) {
    const { csv, filename } = buildCsv(doc, x.kind);
    zip.add(`spreadsheets/${filename}`, csv);
  }
  return used.length;
}

const README = `pOS export
==========

pOS-backup-*.json   Every record in the account. Restore it in pOS from More > Export & backup.
spreadsheets/       One CSV per topic. Opens in Excel, Google Sheets and accounting software.
photos/             Payment screenshots, repair photos, meter photos and profile photos.
                    photo-list.csv says who and what each photo belongs to.
                    photo-index.json lets pOS put each photo back. Don't rename the photos.

Restoring this ZIP brings back the records and their photos. Staff profile photos stay in
the ZIP, because staff join again with new invites.
It holds phone numbers, PANs and payment references. Store it somewhere private.
`;

const asFile = (zip: ZipBuilder, name: string) => new File([zip.finish()], name, { type: "application/zip" });

export async function workspaceBundle(doc: BackupDoc, withPhotos: boolean, options: Options = {}): Promise<Bundle> {
  const zip = new ZipBuilder();
  zip.add("README.txt", README);
  zip.add(`pOS-backup-${doc.exportedOn}.json`, JSON.stringify(doc));
  const sheets = addSheets(zip, doc);
  const { photos, missing } = withPhotos ? await addPhotos(zip, options) : { photos: 0, missing: 0 };
  return { file: asFile(zip, `pOS-export-${doc.exportedOn}.zip`), sheets, photos, missing };
}

export async function photoBundle(day: string, options: Options = {}): Promise<Bundle> {
  const zip = new ZipBuilder();
  const { photos, missing } = await addPhotos(zip, options);
  return { file: asFile(zip, `pOS-photos-${day}.zip`), sheets: 0, photos, missing };
}

export function sheetBundle(doc: BackupDoc): Bundle {
  const zip = new ZipBuilder();
  const sheets = addSheets(zip, doc);
  return { file: asFile(zip, `pOS-spreadsheets-${doc.exportedOn}.zip`), sheets, photos: 0, missing: 0 };
}

export async function personalBundle(json: string, day: string): Promise<Bundle> {
  const zip = new ZipBuilder();
  zip.add(`pOS-my-data-${day}.json`, json);
  const { photos, missing } = await addPhotos(zip, {});
  return { file: asFile(zip, `pOS-my-data-${day}.zip`), sheets: 0, photos, missing };
}
