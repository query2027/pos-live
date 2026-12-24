const enc = new TextEncoder();
const UTF8 = 0x0800;

let table: Uint32Array | null = null;
function crc32(bytes: Uint8Array): number {
  if (!table) {
    table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

const MAX_FILES = 65_535;
const MAX_ZIP_BYTES = 0xffffffff;

export class ZipFull extends Error {}

export class ZipBuilder {
  private parts: BlobPart[] = [];
  private index: BlobPart[] = [];
  private names = new Set<string>();
  private offset = 0;
  private indexSize = 0;
  private stamp = dosTime(new Date());

  freePath(path: string): string {
    const taken = (p: string) => this.names.has(p.toLowerCase());
    if (!taken(path)) return path;
    const dot = path.lastIndexOf(".");
    const [stem, ext] = dot > path.lastIndexOf("/") ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
    for (let n = 2; ; n++) if (!taken(`${stem}-${n}${ext}`)) return `${stem}-${n}${ext}`;
  }

  add(wanted: string, data: string | ArrayBuffer): string {
    const path = this.freePath(wanted);
    const bytes = new Uint8Array(typeof data === "string" ? enc.encode(data) : data);
    const name = enc.encode(path);
    if (this.names.size >= MAX_FILES || this.offset + this.indexSize + bytes.length + 2 * name.length + 98 > MAX_ZIP_BYTES) throw new ZipFull();
    const crc = crc32(bytes);

    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, UTF8, true);
    head.setUint16(10, this.stamp.time, true);
    head.setUint16(12, this.stamp.date, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, bytes.length, true);
    head.setUint32(22, bytes.length, true);
    head.setUint16(26, name.length, true);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, UTF8, true);
    entry.setUint16(12, this.stamp.time, true);
    entry.setUint16(14, this.stamp.date, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, bytes.length, true);
    entry.setUint32(24, bytes.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, this.offset, true);

    this.names.add(path.toLowerCase());
    this.parts.push(head.buffer as ArrayBuffer, path, new Blob([bytes]));
    this.index.push(entry.buffer as ArrayBuffer, path);
    this.offset += 30 + name.length + bytes.length;
    this.indexSize += 46 + name.length;
    return path;
  }

  finish(): Blob {
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.names.size, true);
    end.setUint16(10, this.names.size, true);
    end.setUint32(12, this.indexSize, true);
    end.setUint32(16, this.offset, true);
    return new Blob([...this.parts, ...this.index, end.buffer as ArrayBuffer], { type: "application/zip" });
  }
}

export class ZipTooLarge extends Error {}

export async function isZip(file: Blob): Promise<boolean> {
  const b = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

interface ZipEntry {
  method: number;
  packed: number;
  size: number;
  from: number;
}

export interface ZipFile {
  find(wanted: (path: string) => boolean): string | null;
  read(path: string, maxBytes: number): Promise<Blob | null>;
}

export async function openZip(file: Blob): Promise<ZipFile | null> {
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = new DataView(await file.slice(tailAt).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) return null;
  const count = tail.getUint16(end + 10, true);
  const size = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  const index = new DataView(await file.slice(start, start + size).arrayBuffer());
  const dec = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  for (let i = 0, at = 0; i < count && at + 46 <= index.byteLength; i++) {
    const nameLen = index.getUint16(at + 28, true);
    if (at + 46 + nameLen > index.byteLength) break;
    const path = dec.decode(new Uint8Array(index.buffer, at + 46, nameLen)).normalize("NFC");
    if (!entries.has(path))
      entries.set(path, {
        method: index.getUint16(at + 10, true),
        packed: index.getUint32(at + 20, true),
        size: index.getUint32(at + 24, true),
        from: index.getUint32(at + 42, true),
      });
    at += 46 + nameLen + index.getUint16(at + 30, true) + index.getUint16(at + 32, true);
  }

  return {
    find(wanted) {
      for (const path of entries.keys()) if (wanted(path)) return path;
      return null;
    },
    async read(path, maxBytes) {
      const e = entries.get(path.normalize("NFC"));
      if (!e) return null;
      if (e.size > maxBytes || e.packed > maxBytes) throw new ZipTooLarge();
      const local = new DataView(await file.slice(e.from, e.from + 30).arrayBuffer());
      const dataAt = e.from + 30 + local.getUint16(26, true) + local.getUint16(28, true);
      const packed = file.slice(dataAt, dataAt + e.packed);
      if (e.method === 0) return packed;
      if (e.method === 8 && typeof DecompressionStream !== "undefined")
        return new Response(packed.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
      return null;
    },
  };
}
