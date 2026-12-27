export interface Size {
  width: number;
  height: number;
}

export interface Crop {
  x: number;
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

const ZOOM_LIMIT = 4;
const SMALLEST_FRAME = 160;
const FACE_LINE = 0.42;
const MIDDLE: Point = { x: 0.5, y: 0.5 };

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), max);
const sideAt = (size: Size, zoom: number) => Math.min(size.width, size.height) / zoom;

export const maxZoom = (size: Size) => clamp(Math.min(size.width, size.height) / SMALLEST_FRAME, 1, ZOOM_LIMIT);

function inside(size: Size, crop: Crop): Crop {
  const zoom = clamp(crop.zoom, 1, maxZoom(size));
  const half = sideAt(size, zoom) / 2;
  return { zoom, x: clamp(crop.x, half, size.width - half), y: clamp(crop.y, half, size.height - half) };
}

export const startCrop = (size: Size): Crop => inside(size, { x: size.width / 2, y: size.height * (size.height > size.width ? FACE_LINE : 0.5), zoom: 1 });

export function frameOf(size: Size, crop: Crop): { left: number; top: number; side: number } {
  const side = sideAt(size, crop.zoom);
  return { left: crop.x - side / 2, top: crop.y - side / 2, side };
}

export function moveCrop(size: Size, crop: Crop, dx: number, dy: number): Crop {
  const side = sideAt(size, crop.zoom);
  return inside(size, { ...crop, x: crop.x - dx * side, y: crop.y - dy * side });
}

export function zoomCrop(size: Size, crop: Crop, to: number, at: Point = MIDDLE): Crop {
  const zoom = clamp(to, 1, maxZoom(size));
  const change = sideAt(size, crop.zoom) - sideAt(size, zoom);
  return inside(size, { zoom, x: crop.x + (at.x - 0.5) * change, y: crop.y + (at.y - 0.5) * change });
}

export const turnCrop = (size: Size, crop: Crop): Crop => ({ zoom: crop.zoom, x: size.height - crop.y, y: crop.x });
