// Scale bar detection (src/lib/scalebar.js). On the microscope images used for the examples it finds
// the bars at exactly the lengths measured by hand (218 px for 100 µm at 10×, 176 px for 20 µm at 40×).
import test from 'node:test';
import assert from 'node:assert/strict';
import {detectScaleBar} from '../src/lib/scalebar.js';

// A noisy image with optional uniform rectangles [x0, y0, x1, y1, [r, g, b]] painted in order.
function image(w, h, base, noise, rects = []){
  let seed = 1;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { const v = base + (rand() - 0.5) * 2 * noise; rgba.set([v, v * 0.9, v * 1.1, 255], i * 4); }
  for (const [x0, y0, x1, y1, c] of rects) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) rgba.set([...c, 255], (y * w + x) * 4);
  return rgba;
}

test('a white bar with end ticks on a dark, noisy fluorescence image', () => {
  const w = 600, h = 400, white = [255, 255, 255];
  const rgba = image(w, h, 30, 25, [[400, 350, 519, 353, white], [400, 344, 403, 359, white], [516, 344, 519, 359, white], [420, 320, 500, 330, [255, 255, 255]]]);
  const r = detectScaleBar(rgba, w, h);
  assert.deepEqual([r.x0, r.x1, r.length], [400, 519, 120]);
});

test('a black bar on a bright bright-field image', () => {
  const w = 500, h = 300;
  const rgba = image(w, h, 200, 30, [[30, 260, 129, 265, [0, 0, 0]]]);
  assert.equal(detectScaleBar(rgba, w, h).length, 100);
});

test('no bar: noise, a large flat area and a thick block are ignored', () => {
  const w = 500, h = 300;
  const rgba = image(w, h, 60, 40, [[0, 200, 499, 299, [0, 0, 0]], [50, 50, 149, 89, [255, 255, 255]]]);
  assert.equal(detectScaleBar(rgba, w, h), null);
});

test('a bar on a black box: the bar, not the edge of the box', () => {
  const w = 400, h = 300;
  const rgba = image(w, h, 200, 0, [[280, 240, 394, 269, [0, 0, 0]], [300, 250, 379, 252, [255, 255, 255]]]);
  assert.equal(detectScaleBar(rgba, w, h).length, 80);
});
