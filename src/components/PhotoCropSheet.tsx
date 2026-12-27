import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { FormError, Section, Sheet, Spinner } from "./kit";
import { I } from "./icons";
import { drawCrop, turnPhoto } from "../lib/people";
import { haptic } from "../lib/ui/perf";
import { useT } from "../lib/i18n";
import { maxZoom, moveCrop, startCrop, turnCrop, zoomCrop, type Crop, type Point } from "../../shared/crop";

const STAGE_PX = 640;
const NUDGE = 0.04;
const ZOOM_STEP = 1.15;

interface View {
  photo: HTMLCanvasElement;
  crop: Crop;
}
type Change = (view: View) => Crop;

const KEYS: Record<string, Change> = {
  ArrowLeft: (v) => moveCrop(v.photo, v.crop, -NUDGE, 0),
  ArrowRight: (v) => moveCrop(v.photo, v.crop, NUDGE, 0),
  ArrowUp: (v) => moveCrop(v.photo, v.crop, 0, -NUDGE),
  ArrowDown: (v) => moveCrop(v.photo, v.crop, 0, NUDGE),
  "+": (v) => zoomCrop(v.photo, v.crop, v.crop.zoom * ZOOM_STEP),
  "=": (v) => zoomCrop(v.photo, v.crop, v.crop.zoom * ZOOM_STEP),
  "-": (v) => zoomCrop(v.photo, v.crop, v.crop.zoom / ZOOM_STEP),
};

const pointIn = (el: HTMLElement, e: { clientX: number; clientY: number }): Point => {
  const box = el.getBoundingClientRect();
  return { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height };
};

function Stage({ view, change }: { view: View; change: (fn: Change) => void }) {
  const t = useT();
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const points = useRef(new Map<number, Point>());
  const latest = useRef(change);
  latest.current = change;

  useLayoutEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingQuality = "high";
    drawCrop(ctx, view.photo, view.crop, STAGE_PX);
  }, [view]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = pointIn(el, e);
      latest.current((v) => zoomCrop(v.photo, v.crop, v.crop.zoom * Math.exp(-e.deltaY / 400), at));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    points.current.set(e.pointerId, pointIn(e.currentTarget, e));
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const was = points.current.get(e.pointerId);
    if (!was) return;
    const now = pointIn(e.currentTarget, e);
    const other = [...points.current].find(([id]) => id !== e.pointerId)?.[1];
    points.current.set(e.pointerId, now);
    change((v) => {
      if (!other) return moveCrop(v.photo, v.crop, now.x - was.x, now.y - was.y);
      const moved = moveCrop(v.photo, v.crop, (now.x - was.x) / 2, (now.y - was.y) / 2);
      const from = Math.hypot(was.x - other.x, was.y - other.y);
      const to = Math.hypot(now.x - other.x, now.y - other.y);
      return from > 0 ? zoomCrop(v.photo, moved, (moved.zoom * to) / from, { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 }) : moved;
    });
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => void points.current.delete(e.pointerId);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const fn = KEYS[e.key];
    if (!fn || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    change(fn);
  };

  return (
    <div
      ref={stage}
      className="crop-stage"
      data-no-swipe
      tabIndex={0}
      role="group"
      aria-label={t("Photo position. Use the arrow keys to move it.")}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onKeyDown={onKeyDown}
    >
      <canvas ref={canvas} width={STAGE_PX} height={STAGE_PX} aria-hidden="true" />
    </div>
  );
}

export function PhotoCropSheet({
  photo,
  open,
  busy,
  error,
  onClose,
  onSave,
}: {
  photo: HTMLCanvasElement;
  open: boolean;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (photo: HTMLCanvasElement, crop: Crop) => void;
}) {
  const t = useT();
  const [view, setView] = useState<View>(() => ({ photo, crop: startCrop(photo) }));
  const change = (fn: Change) => {
    if (!busy) setView((v) => ({ ...v, crop: fn(v) }));
  };
  const turn = () => {
    haptic("tap");
    setView((v) => ({ photo: turnPhoto(v.photo), crop: turnCrop(v.photo, v.crop) }));
  };
  const save = () => onSave(view.photo, view.crop);
  const limit = maxZoom(view.photo);

  return (
    <Sheet open={open} onClose={onClose} title="Position the photo" onDone={save} doneLabel="Save photo" busy={busy}>
      <Section>
        <Stage view={view} change={change} />
        <p className="crop-hint">{t("Drag to move. Pinch or use the slider to zoom.")}</p>
        <div className="crop-tools">
          <input
            type="range"
            min={1}
            max={limit}
            step={0.01}
            value={view.crop.zoom}
            disabled={busy || limit <= 1}
            aria-label={t("Zoom")}
            onChange={(e) => {
              const zoom = Number(e.target.value);
              change((v) => zoomCrop(v.photo, v.crop, zoom));
            }}
          />
          <button type="button" className="circle-btn plain" aria-label={t("Rotate photo")} disabled={busy} onClick={turn}>
            <I.rotate />
          </button>
        </div>
        <FormError text={error} />
        <button type="button" className="btn mt12" onClick={save} disabled={busy} aria-busy={busy || undefined}>
          {busy ? <Spinner /> : t("Save photo")}
        </button>
      </Section>
    </Sheet>
  );
}
