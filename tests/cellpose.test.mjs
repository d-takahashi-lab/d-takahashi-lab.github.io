// Cellpose port (src/lib/cellpose.js): the parts around the network. The network itself is replaced by
// stand-ins here; agreement with Python Cellpose on real images was checked separately
// (all 184 cells of the example image match Cellpose 3.1.1.1 with resample = False).
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize99, resize, runTiled, computeMasks, maskFlows, fillAndClean, resizeLabels, smoothLabels, clipToRegion, cellpose, rescaledSize, MAX_PIXELS} from '../src/lib/cellpose.js';

// Two discs side by side, labelled 1 and 2.
function discs(w, h, r){
  const labels = new Int32Array(w * h), centres = [[w * 0.3, h / 2], [w * 0.7, h / 2]];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) centres.forEach(([cx, cy], k) => { if ((x - cx) ** 2 + (y - cy) ** 2 < r * r) labels[y * w + x] = k + 1; });
  return labels;
}
const count = labels => new Set([...labels].filter(v => v)).size;

test('normalize99 maps the 1st and 99th percentiles to 0 and 1, and inverts', () => {
  const img = Float32Array.from({length: 1001}, (_, i) => i);
  const n = normalize99(img);
  assert.ok(Math.abs(n[10]) < 1e-6 && Math.abs(n[990] - 1) < 1e-6);
  const inv = normalize99(img, true);
  assert.ok(Math.abs(inv[10] - 1) < 1e-6 && Math.abs(inv[990]) < 1e-6);
  assert.ok(normalize99(new Float32Array(50).fill(3)).every(v => v === 0), 'a flat image stays 0');
});

test('resize keeps a constant image and a linear ramp', () => {
  const ramp = Float32Array.from({length: 40}, (_, i) => i % 8);
  const big = resize(ramp, 8, 5, 16, 10);
  assert.ok(big.every((v, i) => v >= 0 && v <= 7));
  assert.ok(resize(new Float32Array(64).fill(2), 8, 8, 13, 5).every(v => Math.abs(v - 2) < 1e-6));
});

test('overlapping tiles are averaged back into one image', async () => {
  // a stand-in network that returns the input brightness in all three outputs
  const run = async (batch, n, ly, lx) => { const out = new Float32Array(n * 3 * ly * lx); for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) out.set(batch.subarray(k * 2 * ly * lx, k * 2 * ly * lx + ly * lx), (k * 3 + c) * ly * lx); return out; };
  const w = 500, h = 300, x = Float32Array.from({length: w * h}, (_, i) => (i % w) / w + Math.floor(i / w) / h);
  const r = await runTiled(x, w, h, run, 4);
  assert.ok(r.tiles > 1);
  let worst = 0; for (let i = 0; i < w * h; i++) worst = Math.max(worst, Math.abs(r.prob[i] - x[i]), Math.abs(r.dy[i] - x[i]));
  assert.ok(worst < 1e-5, `largest difference ${worst}`);
});

test('masks are recovered from ideal flows', () => {
  const w = 80, h = 40, truth = discs(w, h, 12);
  const [my, mx] = maskFlows(truth, w, h);
  // the network predicts five times the unit flows, and a positive probability inside cells
  const dy = my.map(v => 5 * v), dx = mx.map(v => 5 * v), prob = Float32Array.from(truth, v => (v ? 5 : -5));
  const labels = computeMasks(dy, dx, prob, w, h);
  assert.equal(count(labels), 2);
  let agree = 0, inside = 0;
  for (let i = 0; i < w * h; i++) if (truth[i]) { inside++; if (labels[i] && labels[i] === labels[truth[i] === 1 ? Math.round(h / 2) * w + Math.round(w * 0.3) : Math.round(h / 2) * w + Math.round(w * 0.7)]) agree++; }
  assert.ok(agree / inside > 0.98, `agreement ${agree / inside}`);
});

test('masks whose flows disagree with the network are removed', () => {
  const w = 80, h = 40, truth = discs(w, h, 12);
  const [my, mx] = maskFlows(truth, w, h);
  const dy = my.map(v => 5 * v), dx = mx.map(v => 5 * v), prob = Float32Array.from(truth, v => (v ? 5 : -5));
  // reverse the flows of the right disc: it still converges (to its edge) but disagrees badly
  for (let i = 0; i < w * h; i++) if (truth[i] === 2) { dy[i] = 0; dx[i] = 5; }
  const labels = computeMasks(dy, dx, prob, w, h);
  assert.equal(count(labels), 1);
});

test('holes are filled and small masks dropped', () => {
  const w = 20, h = 20, labels = new Int32Array(w * h);
  for (let y = 2; y < 12; y++) for (let x = 2; x < 12; x++) labels[y * w + x] = 1;
  labels[6 * w + 6] = 0;                 // a hole
  labels[15 * w + 15] = 2;               // a speck
  fillAndClean(labels, w, h, 15);
  assert.equal(labels[6 * w + 6], 1);
  assert.equal(labels[15 * w + 15], 0);
});

test('labels are scaled like OpenCV nearest-neighbour', () => {
  const small = Int32Array.from([1, 2, 3, 4]);
  assert.deepEqual([...resizeLabels(small, 2, 2, 4, 4)], [1, 1, 2, 2, 1, 1, 2, 2, 3, 3, 4, 4, 3, 3, 4, 4]);
});

test('cells are clipped to the region and renumbered', () => {
  const w = 10, h = 4, labels = new Int32Array(w * h), mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { labels[y * w + x] = x < 5 ? 7 : 9; mask[y * w + x] = x !== 2 && x < 8 ? 1 : 0; }
  // cell 7 is cut in two by the mask (2 + 2 columns): only one piece stays; cell 9 keeps 3 columns
  const r = clipToRegion(labels, mask, w, h, 5);
  assert.equal(r.n, 2);
  assert.ok([...r.labels].every((v, i) => !v || mask[i]));
  assert.equal([...r.labels].filter(v => v === 2).length, 12);
});

test('very large rescaled images are refused', async () => {
  const [W, H] = rescaledSize(4000, 4000, 10);
  assert.ok(W * H > MAX_PIXELS);
  await assert.rejects(cellpose(new Float32Array(16e6), 4000, 4000, 10, async () => { throw new Error('not reached'); }), RangeError);
});

test('smooth scaling follows the interpolated probability and keeps neighbouring masks apart', () => {
  // a small 8 × 8 mask image: a disc of label 1 (probability +5 inside, −5 outside) and label 2 next to it
  const W = 8, H = 8, small = new Int32Array(W * H), prob = new Float32Array(W * H).fill(-5);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if ((x - 3) ** 2 + (y - 3.5) ** 2 < 6) { small[y * W + x] = 1; prob[y * W + x] = 5; }
    else if (x >= 6 && y >= 2 && y <= 5) { small[y * W + x] = 2; prob[y * W + x] = 5; }
  }
  const k = 6, w = W * k, h = H * k, near = resizeLabels(small, W, H, w, h), smooth = smoothLabels(small, prob, W, H, w, h);
  // the same cells, covering about the same area
  for (const L of [1, 2]) {
    const a = near.filter(v => v === L).length, b = smooth.filter(v => v === L).length;
    assert.ok(Math.abs(a - b) / a < 0.15, `label ${L}: ${a} vs ${b}`);
  }
  // fewer outline pixels: the blocky steps are gone
  const edges = L => { let e = 0; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, v = L[i]; if (v && (L[i - 1] !== v || L[i + 1] !== v || L[i - w] !== v || L[i + w] !== v)) e++; } return e; };
  assert.ok(edges(smooth) < edges(near), `${edges(smooth)} vs ${edges(near)}`);
  // nothing where the probability is negative everywhere around
  assert.equal(smooth[0], 0);
});
