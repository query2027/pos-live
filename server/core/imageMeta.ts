import type { detectImageMime } from "./util.ts";

type ImageMime = NonNullable<ReturnType<typeof detectImageMime>>;

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

function exifOrientation(tiff: Uint8Array): number {
  if (tiff.byteLength < 14) return 1;
  const order = ascii(tiff, 0, 2);
  if (order !== "II" && order !== "MM") return 1;
  const little = order === "II";
  const v = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd = v.getUint32(4, little);
  if (ifd + 2 > tiff.byteLength) return 1;
  const count = v.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12;
    if (at + 12 > tiff.byteLength) return 1;
    if (v.getUint16(at, little) !== 0x0112) continue;
    const value = v.getUint16(at + 8, little);
    return value >= 1 && value <= 8 ? value : 1;
  }
  return 1;
}

function orientationSegment(orientation: number): Uint8Array {
  return Uint8Array.from([
    ...[0xff, 0xe1, 0x00, 0x22],
    ...[0x45, 0x78, 0x69, 0x66, 0x00, 0x00],
    ...[0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08],
    ...[0x00, 0x01],
    ...[0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00],
    ...[0x00, 0x00, 0x00, 0x00],
  ]);
}

const EOI = Uint8Array.from([0xff, 0xd9]);

function keepJpegSegment(marker: number, b: Uint8Array, at: number, length: number): boolean {
  if (marker === 0xfe) return false;
  if (marker < 0xe0 || marker > 0xef) return true;
  if (marker === 0xe0) return length >= 7 && ascii(b, at + 4, 5) === "JFIF\0";
  if (marker === 0xe2) return length >= 14 && ascii(b, at + 4, 12) === "ICC_PROFILE\0";
  return marker === 0xee;
}

function stripJpeg(b: Uint8Array): Uint8Array | null {
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 1;
  let scanned = false;
  let at = 2;
  while (at < b.byteLength) {
    if (b[at] !== 0xff) return null;
    while (at + 1 < b.byteLength && b[at + 1] === 0xff) at++;
    const marker = b[at + 1];
    if (marker === undefined) break;
    if (marker === 0xd9) break;
    if (at + 4 > b.byteLength) return null;
    const length = (b[at + 2] << 8) | b[at + 3];
    let end = at + 2 + length;
    if (length < 2 || end > b.byteLength) return null;
    if (marker === 0xe1 && length >= 8 && ascii(b, at + 4, 6) === "Exif\0\0") orientation = exifOrientation(b.subarray(at + 10, end));
    const keep = keepJpegSegment(marker, b, at, length);
    if (marker === 0xda) {
      scanned = true;
      while (end < b.byteLength) {
        const next = b[end + 1];
        if (b[end] === 0xff && next !== undefined && next !== 0x00 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) break;
        end++;
      }
    }
    if (keep) parts.push(b.subarray(at, end));
    at = end;
  }
  if (!scanned) return null;
  if (orientation > 1) parts.splice(1, 0, orientationSegment(orientation));
  parts.push(EOI);
  return join(parts);
}

const PNG_KEEP = new Set([
  ...["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "cICP", "sBIT", "bKGD", "pHYs"],
  ...["acTL", "fcTL", "fdAT"],
]);

function stripPng(b: Uint8Array): Uint8Array | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= b.byteLength) {
    const end = at + 12 + v.getUint32(at);
    if (end > b.byteLength) return null;
    const type = ascii(b, at + 4, 4);
    if (PNG_KEEP.has(type)) parts.push(b.subarray(at, end));
    if (type === "IEND") return join(parts);
    at = end;
  }
  return null;
}

const WEBP_KEEP = new Set(["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"]);
const WEBP_EXIF_AND_XMP = 0x08 | 0x04;

function stripWebp(b: Uint8Array): Uint8Array | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const fileEnd = Math.min(b.byteLength, 8 + v.getUint32(4, true));
  const parts: Uint8Array[] = [];
  let at = 12;
  while (at + 8 <= fileEnd) {
    const size = v.getUint32(at + 4, true);
    const end = at + 8 + size;
    if (end > fileEnd) return null;
    const type = ascii(b, at, 4);
    if (WEBP_KEEP.has(type)) {
      const chunk = b.slice(at, end);
      if (type === "VP8X" && size >= 1) chunk[8] &= ~WEBP_EXIF_AND_XMP;
      parts.push(chunk);
      if (size % 2) parts.push(new Uint8Array(1));
    }
    at = end + (size % 2);
  }
  if (!parts.length) return null;
  const head = b.slice(0, 12);
  const out = join([head, ...parts]);
  new DataView(out.buffer).setUint32(4, out.byteLength - 8, true);
  return out;
}

export function stripImageMetadata(bytes: ArrayBuffer, mime: ImageMime): ArrayBuffer | null {
  const b = new Uint8Array(bytes);
  const out = mime === "image/jpeg" ? stripJpeg(b) : mime === "image/png" ? stripPng(b) : stripWebp(b);
  return out ? (out.buffer as ArrayBuffer) : null;
}
