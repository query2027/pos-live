import assert from "node:assert/strict";
import { test } from "node:test";
import { frameOf, maxZoom, moveCrop, startCrop, turnCrop, zoomCrop } from "../../shared/crop.ts";

const PORTRAIT = { width: 1000, height: 2000 };
const LANDSCAPE = { width: 2000, height: 1000 };
const SQUARE = { width: 1000, height: 1000 };

test("a portrait photo starts above the middle, where faces are", () => {
  assert.deepEqual(startCrop(PORTRAIT), { x: 500, y: 840, zoom: 1 });
  assert.deepEqual(frameOf(PORTRAIT, startCrop(PORTRAIT)), { left: 0, top: 340, side: 1000 });
  assert.deepEqual(startCrop(LANDSCAPE), { x: 1000, y: 500, zoom: 1 });
});

test("the frame can't leave the photo", () => {
  const start = startCrop(PORTRAIT);
  assert.deepEqual(moveCrop(PORTRAIT, start, 10, 10), { x: 500, y: 500, zoom: 1 });
  assert.deepEqual(moveCrop(PORTRAIT, start, -10, -10), { x: 500, y: 1500, zoom: 1 });
});

test("zooming keeps the chosen point in place", () => {
  const zoomed = zoomCrop(SQUARE, startCrop(SQUARE), 2, { x: 0.25, y: 0.25 });
  assert.deepEqual(zoomed, { x: 375, y: 375, zoom: 2 });
  const { left, side } = frameOf(SQUARE, zoomed);
  assert.equal(left + side * 0.25, 250);
});

test("small photos can't be zoomed until they blur", () => {
  assert.equal(maxZoom(PORTRAIT), 4);
  assert.equal(maxZoom({ width: 320, height: 400 }), 2);
  assert.equal(maxZoom({ width: 100, height: 100 }), 1);
  assert.equal(zoomCrop({ width: 320, height: 400 }, { x: 160, y: 200, zoom: 1 }, 9).zoom, 2);
});

test("four quarter turns bring the frame back", () => {
  const start = { x: 400, y: 840, zoom: 2 };
  const once = turnCrop(PORTRAIT, start);
  assert.deepEqual(once, { x: 1160, y: 400, zoom: 2 });
  assert.deepEqual(turnCrop(LANDSCAPE, turnCrop(PORTRAIT, turnCrop(LANDSCAPE, once))), start);
});
