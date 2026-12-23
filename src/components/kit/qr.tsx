import { useEffect, useState, type ReactNode } from "react";

export function QR({ text, label, size = 220, caption }: { text: string; label: string; size?: number; caption?: ReactNode }) {
  const [qr, setQr] = useState<{ svg: string; count: number } | null>(null);
  useEffect(() => {
    let alive = true;
    buildQr(text).then((q) => {
      if (alive) setQr(q);
    });
    return () => {
      alive = false;
    };
  }, [text]);
  const px = qr ? snapQrSize(qr.count, size) : size;
  return (
    <figure className="qr" role="img" aria-label={label}>
      {qr ? (
        <div className="qr-code" style={{ width: px }} dangerouslySetInnerHTML={{ __html: qr.svg }} />
      ) : (
        <div className="qr-code sk" style={{ width: size }} />
      )}
      {caption ? <figcaption className="qr-caption">{caption}</figcaption> : null}
    </figure>
  );
}

const QR_QUIET = 4;

interface QrMatrix {
  count: number;
  svg: string;
}

async function buildQr(text: string, level: "L" | "M" | "Q" | "H" = "M"): Promise<QrMatrix> {
  const { default: qrcode } = await import("qrcode-generator");
  const q = qrcode(0, level);
  q.addData(text, "Byte");
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!q.isDark(r, c)) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && q.isDark(r, c)) c++;
      const len = c - start;
      d += `M${start} ${r}h${len}v1h-${len}z`;
    }
  }
  const side = n + QR_QUIET * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-${QR_QUIET} -${QR_QUIET} ${side} ${side}" shape-rendering="crispEdges" aria-hidden="true"><rect x="-${QR_QUIET}" y="-${QR_QUIET}" width="${side}" height="${side}" fill="#fff"/><path fill="#000" d="${d}"/></svg>`;
  return { count: n, svg };
}

function snapQrSize(count: number, target: number, dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1): number {
  const side = count + QR_QUIET * 2;
  const perModule = Math.floor((target * dpr) / side);
  if (perModule < 2) return target;
  const snapped = (perModule * side) / dpr;
  return snapped >= target * 0.8 ? snapped : target;
}
