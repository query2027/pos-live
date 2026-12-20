#!/usr/bin/env node
// Exports the illustration sources in design/art-src/ to public/img/art/*.webp (480 x 360, transparent).
//
//   npm i --no-save sharp && node scripts/export-art.mjs            # everything
//   npm i --no-save sharp && node scripts/export-art.mjs paid upi-pay  # only these
//
// - design/art-src/*.svg        vector scenes (paid, upi-pay, whatsapp, call). The Google Pay, PhonePe, Paytm, BHIM
//                               and UPI marks inside paid.svg and upi-pay.svg are verbatim copies of public/img/brand/*.svg.
//                               If you swap a brand file, paste its artwork into the matching tile group, then re-run.
// - design/art-src/raster/*.jpg 3D masters on a white background. The white that touches the edge is keyed out,
//                               the art is trimmed and centred with a 14px margin.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const sharp = createRequire(import.meta.url)("sharp");
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const SRC = path.join(root, "design/art-src");
const OUT = path.join(root, "public/img/art");
const W = 480,
  H = 360;
const only = new Set(process.argv.slice(2));
const want = (name) => !only.size || only.has(name);

async function exportSvg(input, output) {
  const buf = await sharp(fs.readFileSync(input), { density: 144 }).resize(W, H).webp({ quality: 90, alphaQuality: 100, effort: 6 }).toBuffer();
  fs.writeFileSync(output, buf);
}

async function exportRaster(input, output) {
  const { data, info } = await sharp(input).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const n = w * h,
    T = 10,
    D = 56,
    BAND = 2;
  const dist = new Uint8Array(n);
  for (let i = 0; i < n; i++) dist[i] = 255 - Math.min(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
  const bg = new Uint8Array(n),
    q = new Int32Array(n);
  let qh = 0,
    qt = 0;
  const push = (i) => {
    if (!bg[i] && dist[i] < T) {
      bg[i] = 1;
      q[qt++] = i;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  while (qh < qt) {
    const i = q[qh++],
      x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  // distance (in px, up to BAND) from the background region, for soft anti-aliased edges
  const near = new Uint8Array(n);
  let ring = [];
  for (let i = 0; i < n; i++) if (bg[i]) ring.push(i);
  for (let step = 1; step <= BAND; step++) {
    const next = [];
    for (const i of ring) {
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w])
        if (j >= 0 && j < n && !bg[j] && !near[j]) {
          near[j] = step;
          next.push(j);
        }
    }
    ring = next;
  }
  const out = Buffer.alloc(n * 4);
  for (let i = 0; i < n; i++) {
    let a = bg[i] ? 0 : near[i] ? Math.min(1, dist[i] / D) : 1;
    for (let c = 0; c < 3; c++) {
      const v = data[i * 3 + c];
      out[i * 4 + c] = a > 0 ? Math.max(0, Math.min(255, Math.round((v - 255 * (1 - a)) / a))) : 0;
    }
    out[i * 4 + 3] = Math.round(a * 255);
  }
  const keyed = await sharp(out, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .toBuffer();
  const trimmed = await sharp(keyed).trim({ threshold: 1 }).toBuffer({ resolveWithObject: true });
  const pad = 14;
  const fit = await sharp(trimmed.data)
    .resize(W - pad * 2, H - pad * 2, { fit: "inside" })
    .toBuffer({ resolveWithObject: true });
  const buf = await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: fit.data, left: Math.round((W - fit.info.width) / 2), top: Math.round((H - fit.info.height) / 2) }])
    .webp({ quality: 88, alphaQuality: 95, effort: 6 })
    .toBuffer();
  fs.writeFileSync(output, buf);
}

for (const f of fs.readdirSync(SRC).filter((f) => f.endsWith(".svg"))) {
  const name = f.replace(/\.svg$/, "");
  if (!want(name)) continue;
  await exportSvg(path.join(SRC, f), path.join(OUT, `${name}.webp`));
  console.log("svg   ", name);
}
for (const f of fs.readdirSync(path.join(SRC, "raster")).filter((f) => /\.(jpe?g|png)$/.test(f))) {
  const name = f.replace(/\.(jpe?g|png)$/, "");
  if (!want(name)) continue;
  await exportRaster(path.join(SRC, "raster", f), path.join(OUT, `${name}.webp`));
  console.log("raster", name);
}
