import assert from "node:assert/strict";
import { test } from "node:test";
import { stripImageMetadata } from "../../server/core/imageMeta.ts";

const text = (s: string) => Array.from(s, (ch) => ch.charCodeAt(0));
const file = (...parts: number[][]) => Uint8Array.from(parts.flat()).buffer as ArrayBuffer;
const bytes = (b: ArrayBuffer | null) => {
  assert.ok(b, "the photo was refused");
  return Array.from(new Uint8Array(b));
};
const holds = (all: number[], part: number[]) => all.some((_, i) => part.every((v, k) => all[i + k] === v));

const SECRET = text("SECRET-PLACE");

const segment = (marker: number, body: number[]) => [0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
const JFIF = segment(0xe0, [...text("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const exif = (orientation: number) =>
  segment(0xe1, [
    ...text("Exif\0\0"),
    ...[0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8],
    ...[0, 1],
    ...[0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0],
    ...[0, 0, 0, 0],
    ...SECRET,
  ]);
const TABLE = segment(0xdb, [0, 7, 7, 7]);
const SCAN = [...segment(0xda, [9]), 1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4];
const jpeg = (orientation: number) =>
  file([0xff, 0xd8], JFIF, exif(orientation), segment(0xfe, SECRET), segment(0xed, SECRET), TABLE, SCAN, [0xff, 0xd9], SECRET);

test("JPEG: location, comments and anything after the picture are removed", () => {
  const out = bytes(stripImageMetadata(jpeg(1), "image/jpeg"));
  assert.deepEqual(out, [0xff, 0xd8, ...JFIF, ...TABLE, ...SCAN, 0xff, 0xd9]);
});

test("JPEG: a sideways photo keeps its orientation and nothing else from Exif", () => {
  const once = stripImageMetadata(jpeg(6), "image/jpeg");
  const out = bytes(once);
  assert.ok(!holds(out, SECRET));
  assert.ok(holds(out, [0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6]));
  assert.ok(holds(out, SCAN));
  assert.ok(once);
  assert.deepEqual(bytes(stripImageMetadata(once, "image/jpeg")), out);
});

test("JPEG: a file cut off before the picture is refused", () => {
  assert.equal(stripImageMetadata(file([0xff, 0xd8, 0xff, 0xe0, 0]), "image/jpeg"), null);
  assert.equal(stripImageMetadata(file([0xff, 0xd8], JFIF), "image/jpeg"), null);
});

const chunk = (type: string, body: number[]) => [0, 0, 0, body.length, ...text(type), ...body, 0, 0, 0, 0];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

test("PNG: text and Exif chunks are removed", () => {
  const head = chunk("IHDR", [1, 2, 3]);
  const data = chunk("IDAT", [4, 5]);
  const end = chunk("IEND", []);
  const out = bytes(stripImageMetadata(file(PNG, head, chunk("tEXt", SECRET), chunk("eXIf", SECRET), data, end, SECRET), "image/png"));
  assert.deepEqual(out, [...PNG, ...head, ...data, ...end]);
  assert.equal(stripImageMetadata(file(PNG, head, data), "image/png"), null);
});

const riff = (type: string, body: number[]) => [...text(type), body.length, 0, 0, 0, ...body, ...(body.length % 2 ? [0] : [])];

test("WebP: Exif and XMP chunks are removed, with their flags", () => {
  const picture = riff("VP8L", [1, 2, 3]);
  const parts = [...riff("VP8X", [0x1c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...picture, ...riff("EXIF", SECRET), ...riff("XMP ", SECRET)];
  const out = bytes(stripImageMetadata(file(text("RIFF"), [parts.length + 4, 0, 0, 0], text("WEBP"), parts), "image/webp"));
  assert.ok(!holds(out, SECRET));
  assert.ok(holds(out, picture));
  assert.equal(out[20], 0x10);
  assert.equal(out[4], out.length - 8);
});
