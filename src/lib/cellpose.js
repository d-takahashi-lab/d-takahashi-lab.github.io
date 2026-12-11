// Cellpose (cyto3) for Cell Shape Analyzer: the pre-processing, tiling and mask reconstruction of
// Cellpose 3.1.1.1 rewritten in JavaScript, with the network itself run by ONNX Runtime (in the
// browser; see cellpose-browser.js). Pure functions only, shared with the tests.
// The network is passed in as run(batch, n, ly, lx), taking n tiles of 2 × ly × lx floats and returning
// n × 3 × ly × lx floats (Y flow, X flow, cell probability).
// Masks are computed at the network's resolution (as Cellpose with resample = False) and then scaled
// back with smooth outlines (smoothLabels), which brings them close to Cellpose with resample = True.
// On the example image the result matches Python Cellpose 3.1.1.1 (resample = False) cell for cell.
//
// Ported from Cellpose (https://github.com/MouseLand/cellpose):
// Copyright © 2020 Howard Hughes Medical Institute. Redistribution and use in source and binary forms,
// with or without modification, are permitted under the BSD 3-Clause licence; its full text, including
// the disclaimer, is in site-public/cellpose/LICENSE-cellpose.txt.

export const DIAM_MEAN = 30;   // cyto3 was trained with cells rescaled to a 30-pixel diameter
// Largest image (pixels after rescaling) analysed at once, to keep memory within a few hundred MB.
export const MAX_PIXELS = 16e6;
export const rescaledSize = (w, h, diameter) => [Math.max(1, Math.trunc(w * DIAM_MEAN / diameter)), Math.max(1, Math.trunc(h * DIAM_MEAN / diameter))];
const BSIZE = 224;

/* ---------- Pre-processing ---------- */
// 0 at the 1st and 1 at the 99th percentile (percentiles from a subsample on large images).
export function normalize99(img, invert = false){
  const n = img.length, step = Math.max(1, Math.floor(n / 500000)), s = [];
  for (let i = 0; i < n; i += step) s.push(img[i]);
  s.sort((a, b) => a - b);
  const pct = p => { const k = (s.length - 1) * p / 100, f = Math.floor(k), c = Math.min(s.length - 1, f + 1); return s[f] + (s[c] - s[f]) * (k - f); };
  const lo = pct(1), hi = pct(99), out = new Float32Array(n);
  if (hi - lo > 1e-3) for (let i = 0; i < n; i++) out[i] = (img[i] - lo) / (hi - lo);
  if (invert) for (let i = 0; i < n; i++) out[i] = 1 - out[i];
  return out;
}

// Bilinear resize (pixel centres aligned, like OpenCV's INTER_LINEAR).
export function resize(img, w, h, W, H){
  const out = new Float32Array(W * H), sx = w / W, sy = h / H;
  for (let y = 0; y < H; y++) {
    let fy = (y + 0.5) * sy - 0.5; fy = Math.max(0, Math.min(h - 1, fy));
    const y0 = Math.floor(fy), y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < W; x++) {
      let fx = (x + 0.5) * sx - 0.5; fx = Math.max(0, Math.min(w - 1, fx));
      const x0 = Math.floor(fx), x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      out[y * W + x] = (img[y0 * w + x0] * (1 - tx) + img[y0 * w + x1] * tx) * (1 - ty) + (img[y1 * w + x0] * (1 - tx) + img[y1 * w + x1] * tx) * ty;
    }
  }
  return out;
}

const padOf = L => { const p = 16 * Math.ceil(L / 16) - L; return [8 + (p >> 1), 8 + p - (p >> 1)]; };
const linspace = (a, b, n) => (n === 1 ? [a] : Array.from({length: n}, (_, i) => Math.floor(a + (b - a) * i / (n - 1))));
function taper(ly, lx){
  const b = Math.max(BSIZE, ly, lx), m = new Float32Array(b);
  const mean = (b - 1) / 2;
  for (let i = 0; i < b; i++) m[i] = 1 / (1 + Math.exp((Math.abs(i - mean) - (b / 2 - 20)) / 7.5));
  const oy = (b >> 1) - (ly >> 1), ox = (b >> 1) - (lx >> 1), out = new Float32Array(ly * lx);
  for (let y = 0; y < ly; y++) for (let x = 0; x < lx; x++) out[y * lx + x] = m[oy + y] * m[ox + x];
  return out;
}

/* ---------- Network on overlapping tiles ---------- */
// x: normalised image (w × h). Returns {dy, dx, prob} of the same size.
export async function runTiled(x, w, h, run, batchSize = 8, onProgress){
  const [py1, py2] = padOf(h), [px1, px2] = padOf(w);
  const Ly = h + py1 + py2, Lx = w + px1 + px2, img = new Float32Array(Ly * Lx);
  for (let y = 0; y < h; y++) img.set(x.subarray(y * w, y * w + w), (y + py1) * Lx + px1);
  const ly = Math.min(BSIZE, Ly), lx = Math.min(BSIZE, Lx);
  const ny = Ly <= BSIZE ? 1 : Math.ceil(1.2 * Ly / BSIZE), nx = Lx <= BSIZE ? 1 : Math.ceil(1.2 * Lx / BSIZE);
  const tiles = [];
  for (const ys of linspace(0, Ly - ly, ny)) for (const xs of linspace(0, Lx - lx, nx)) tiles.push([ys, xs]);
  const acc = new Float32Array(3 * Ly * Lx), wsum = new Float32Array(Ly * Lx), mask = taper(ly, lx);
  for (let t0 = 0; t0 < tiles.length; t0 += batchSize) {
    const part = tiles.slice(t0, t0 + batchSize), batch = new Float32Array(part.length * 2 * ly * lx);
    part.forEach(([ys, xs], k) => { for (let y = 0; y < ly; y++) batch.set(img.subarray((ys + y) * Lx + xs, (ys + y) * Lx + xs + lx), k * 2 * ly * lx + y * lx); });
    const out = await run(batch, part.length, ly, lx);
    part.forEach(([ys, xs], k) => {
      for (let c = 0; c < 3; c++) for (let y = 0; y < ly; y++) for (let x2 = 0; x2 < lx; x2++) {
        const m = mask[y * lx + x2];
        acc[c * Ly * Lx + (ys + y) * Lx + xs + x2] += out[((k * 3 + c) * ly + y) * lx + x2] * m;
        if (c === 0) wsum[(ys + y) * Lx + xs + x2] += m;
      }
    });
    onProgress?.(Math.min(tiles.length, t0 + batchSize), tiles.length);
  }
  const crop = c => { const o = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x2 = 0; x2 < w; x2++) { const j = (y + py1) * Lx + x2 + px1; o[y * w + x2] = acc[c * Ly * Lx + j] / wsum[j]; } return o; };
  return {dy: crop(0), dx: crop(1), prob: crop(2), tiles: tiles.length};
}

/* ---------- Masks from flows ---------- */
// Euler integration of the flows (bilinear), as Cellpose's steps_interp on the CPU.
function followFlows(dy, dx, w, h, ys, xs, niter){
  const n = ys.length, py = Float32Array.from(ys), px = Float32Array.from(xs);
  for (let t = 0; t < niter; t++) for (let i = 0; i < n; i++) {
    const y = py[i], x = px[i];
    let yf = Math.trunc(y), xf = Math.trunc(x);
    const fy = y - yf, fx = x - xf;
    yf = Math.min(h - 1, Math.max(0, yf)); xf = Math.min(w - 1, Math.max(0, xf));
    const yf1 = Math.min(h - 1, yf + 1), xf1 = Math.min(w - 1, xf + 1);
    const a = yf * w + xf, b = yf * w + xf1, c = yf1 * w + xf, d = yf1 * w + xf1;
    const w00 = (1 - fy) * (1 - fx), w01 = (1 - fy) * fx, w10 = fy * (1 - fx), w11 = fy * fx;
    py[i] = Math.min(h - 1, Math.max(0, y + dy[a] * w00 + dy[b] * w01 + dy[c] * w10 + dy[d] * w11));
    px[i] = Math.min(w - 1, Math.max(0, x + dx[a] * w00 + dx[b] * w01 + dx[c] * w10 + dx[d] * w11));
  }
  return [py, px];
}

function maxPool(src, w, h, k){
  const r = k >> 1, tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = -Infinity; for (let d = -r; d <= r; d++) { const xx = x + d; if (xx >= 0 && xx < w && src[y * w + xx] > m) m = src[y * w + xx]; } tmp[y * w + x] = m; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = -Infinity; for (let d = -r; d <= r; d++) { const yy = y + d; if (yy >= 0 && yy < h && tmp[yy * w + x] > m) m = tmp[yy * w + x]; } out[y * w + x] = m; }
  return out;
}

// Histogram of the final positions; peaks with more than 10 pixels seed masks, which grow (5 steps,
// 3 × 3) over histogram bins holding more than 2 pixels; each pixel takes the mask of its end point.
export function getMasks(py, px, ys, xs, w, h, maxFraction = 0.4){
  const R = 20, W = w + 2 * R, H = h + 2 * R, n = ys.length;
  const hist = new Float32Array(W * H), end = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const y = Math.min(h + R - 1, Math.max(0, Math.trunc(py[i]) + R)), x = Math.min(w + R - 1, Math.max(0, Math.trunc(px[i]) + R));
    end[i] = y * W + x; hist[end[i]]++;
  }
  const hmax = maxPool(hist, W, H, 5), seeds = [];
  for (let j = 0; j < W * H; j++) if (hist[j] > 10 && hist[j] - hmax[j] > -1e-6) seeds.push(j);
  seeds.sort((a, b) => hist[a] - hist[b]);
  const M = new Int32Array(W * H);
  seeds.forEach((s, k) => {
    const sy = Math.floor(s / W), sx = s % W;
    let sm = new Uint8Array(121); sm[60] = 1;
    for (let it = 0; it < 5; it++) {
      const nx = new Uint8Array(121);
      for (let y = 0; y < 11; y++) for (let x = 0; x < 11; x++) {
        let on = 0;
        for (let dy2 = -1; dy2 <= 1 && !on; dy2++) for (let dx2 = -1; dx2 <= 1; dx2++) { const yy = y + dy2, xx = x + dx2; if (yy >= 0 && yy < 11 && xx >= 0 && xx < 11 && sm[yy * 11 + xx]) { on = 1; break; } }
        const gy = sy - 5 + y, gx = sx - 5 + x;
        nx[y * 11 + x] = on && gy >= 0 && gy < H && gx >= 0 && gx < W && hist[gy * W + gx] > 2 ? 1 : 0;
      }
      sm = nx;
    }
    for (let y = 0; y < 11; y++) for (let x = 0; x < 11; x++) if (sm[y * 11 + x]) { const gy = sy - 5 + y, gx = sx - 5 + x; if (gy >= 0 && gy < H && gx >= 0 && gx < W) M[gy * W + gx] = k + 1; }
  });
  const labels = new Int32Array(w * h);
  for (let i = 0; i < n; i++) labels[ys[i] * w + xs[i]] = M[end[i]];
  // drop masks covering more than maxFraction of the image, then renumber
  const count = new Map();
  for (const v of labels) if (v) count.set(v, (count.get(v) || 0) + 1);
  const big = w * h * maxFraction, remap = new Map(); let next = 1;
  for (const [v, c] of [...count].sort((a, b) => a[0] - b[0])) if (c <= big) remap.set(v, next++);
  for (let i = 0; i < labels.length; i++) labels[i] = labels[i] ? remap.get(labels[i]) || 0 : 0;
  return labels;
}

// Flows a mask would have (diffusion from its centre, Cellpose's masks_to_flows_cpu).
export function maskFlows(labels, w, h){
  const n = labels.reduce((a, b) => Math.max(a, b), 0), my = new Float32Array(w * h), mx = new Float32Array(w * h);
  const box = Array.from({length: n + 1}, () => [h, w, -1, -1]), pix = Array.from({length: n + 1}, () => []);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const L = labels[y * w + x]; if (!L) continue; const b = box[L]; if (y < b[0]) b[0] = y; if (x < b[1]) b[1] = x; if (y > b[2]) b[2] = y; if (x > b[3]) b[3] = x; pix[L].push(y * w + x); }
  for (let L = 1; L <= n; L++) {
    if (!pix[L].length) continue;
    const [y0, x0, y1, x1] = box[L], ly = y1 - y0 + 3, lx = x1 - x0 + 3;
    const yy = pix[L].map(p => Math.floor(p / w) - y0 + 1), xx = pix[L].map(p => p % w - x0 + 1);
    const ym = yy.reduce((a, b) => a + b, 0) / yy.length, xm = xx.reduce((a, b) => a + b, 0) / xx.length;
    let best = 0, bd = Infinity;
    for (let k = 0; k < yy.length; k++) { const d2 = (xx[k] - xm) ** 2 + (yy[k] - ym) ** 2; if (d2 < bd) { bd = d2; best = k; } }
    const c = yy[best] * lx + xx[best], niter = 2 * (ly + lx), T = new Float64Array(ly * lx), nv = new Float64Array(yy.length);
    const idx = yy.map((y, k) => y * lx + xx[k]);
    for (let t = 0; t < niter; t++) {   // all mask pixels updated together from the previous step
      T[c] += 1;
      for (let k = 0; k < idx.length; k++) { const j = idx[k]; nv[k] = (T[j] + T[j - lx] + T[j + lx] + T[j - 1] + T[j + 1] + T[j - lx - 1] + T[j - lx + 1] + T[j + lx - 1] + T[j + lx + 1]) / 9; }
      for (let k = 0; k < idx.length; k++) T[idx[k]] = nv[k];
    }
    for (let k = 0; k < yy.length; k++) {
      const j = yy[k] * lx + xx[k], dy = T[j + lx] - T[j - lx], dx = T[j + 1] - T[j - 1], norm = Math.hypot(dy, dx) + 1e-60;
      my[pix[L][k]] = dy / norm; mx[pix[L][k]] = dx / norm;
    }
  }
  return [my, mx, n];
}

// Removes masks whose flows disagree with the network's (mean squared error above threshold).
export function removeBadFlows(labels, dy, dx, w, h, threshold){
  const [my, mx, n] = maskFlows(labels, w, h), err = new Float64Array(n + 1), cnt = new Float64Array(n + 1);
  for (let i = 0; i < w * h; i++) { const L = labels[i]; if (!L) continue; err[L] += (my[i] - dy[i] / 5) ** 2 + (mx[i] - dx[i] / 5) ** 2; cnt[L]++; }
  for (let i = 0; i < w * h; i++) { const L = labels[i]; if (L && err[L] / cnt[L] > threshold) labels[i] = 0; }
  return labels;
}

// Fill holes in every mask and drop masks smaller than minSize pixels; renumber 1…n.
export function fillAndClean(labels, w, h, minSize = 15){
  const n = labels.reduce((a, b) => Math.max(a, b), 0), size = new Int32Array(n + 1);
  for (const v of labels) size[v]++;
  // holes: background components not touching the border and enclosed by one label
  const seen = new Uint8Array(w * h), stack = [];
  for (let s = 0; s < w * h; s++) {
    if (labels[s] || seen[s]) continue;
    const comp = []; let border = false, owner = -1, mixed = false;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % w, y = (i - x) / w; comp.push(i);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0) continue;
        if (labels[j]) { if (owner < 0) owner = labels[j]; else if (owner !== labels[j]) mixed = true; }
        else if (!seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!border && !mixed && owner > 0) for (const i of comp) labels[i] = owner;
  }
  const remap = new Int32Array(n + 1); let next = 1;
  for (let L = 1; L <= n; L++) if (size[L] >= minSize) remap[L] = next++;
  for (let i = 0; i < labels.length; i++) labels[i] = remap[labels[i]];
  return labels;
}

// Masks from network output at its own resolution.
export function computeMasks(dy, dx, prob, w, h, {cellprobThreshold = 0, flowThreshold = 0.4, niter = 200, minSize = 15} = {}){
  const ys = [], xs = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (prob[y * w + x] > cellprobThreshold) { ys.push(y); xs.push(x); }
  if (!ys.length) return new Int32Array(w * h);
  const fy = new Float32Array(w * h), fx = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) if (prob[i] > cellprobThreshold) { fy[i] = dy[i] / 5; fx[i] = dx[i] / 5; }
  const [py, px] = followFlows(fy, fx, w, h, ys, xs, niter);
  let labels = getMasks(py, px, ys, xs, w, h);
  if (flowThreshold > 0 && labels.some(v => v)) labels = removeBadFlows(labels, dy, dx, w, h, flowThreshold);
  return fillAndClean(labels, w, h, minSize);
}

// Nearest-neighbour scaling of a label image (as OpenCV's INTER_NEAREST).
export function resizeLabels(labels, w, h, W, H){
  const out = new Int32Array(W * H);
  for (let y = 0; y < H; y++) { const sy = Math.min(h - 1, Math.floor(y * h / H)); for (let x = 0; x < W; x++) out[y * W + x] = labels[sy * w + Math.min(w - 1, Math.floor(x * w / W))]; }
  return out;
}

// Masks found at the network's size (W × H) scaled to the image's size (w × h) with smooth outlines,
// instead of the blocky outlines of nearest-neighbour scaling. Each image pixel looks at the 4 × 4
// nearest network pixels, weighted by a Gaussian of their distance (sigma in network pixels): the edge
// between a cell and the background follows the weighted mean cell probability (above threshold =
// cell), and the edge between neighbouring masks (or a discarded mask) follows the larger summed weight.
export function smoothLabels(small, prob, W, H, w, h, threshold = 0, sigma = 0.85){
  const out = new Int32Array(w * h), sx = W / w, sy = H / h, k2 = -1 / (2 * sigma * sigma);
  const lab = new Int32Array(16), wt = new Float64Array(16), pr = new Float64Array(16);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(H - 1, (y + 0.5) * sy - 0.5)), by = Math.floor(fy) - 1;
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(W - 1, (x + 0.5) * sx - 0.5)), bx = Math.floor(fx) - 1;
      let n = 0, sum = 0, p = 0;
      for (let j = 0; j < 4; j++) {
        const yy = by + j;
        if (yy < 0 || yy >= H) continue;
        const dy2 = (yy - fy) ** 2;
        for (let i = 0; i < 4; i++) {
          const xx = bx + i;
          if (xx < 0 || xx >= W) continue;
          const g = Math.exp((dy2 + (xx - fx) ** 2) * k2), q = yy * W + xx;
          lab[n] = small[q]; wt[n] = g; pr[n] = prob[q]; n++; sum += g; p += prob[q] * g;
        }
      }
      if (p <= threshold * sum) continue;
      // summed weight of each mask, and of cell-like pixels without a mask (discarded masks)
      let best = 0, bestW = 0, none = 0;
      for (let a = 0; a < n; a++) {
        if (!lab[a]) { if (pr[a] > threshold) none += wt[a]; continue; }
        if (lab[a] === best) continue;
        let s = 0;
        for (let b = 0; b < n; b++) if (lab[b] === lab[a]) s += wt[b];
        if (s > bestW) { bestW = s; best = lab[a]; }
      }
      if (best && bestW >= none) out[y * w + x] = best;
    }
  }
  return out;
}

// Whole pipeline: gray (w × h, any range), expected cell diameter in pixels.
export async function cellpose(gray, w, h, diameter, run, {invert = false, cellprobThreshold = 0, flowThreshold = 0.4, smooth = true, sigma = 0.85, onProgress} = {}){
  const t0 = performance.now();
  const [W, H] = rescaledSize(w, h, diameter);
  if (W * H > MAX_PIXELS) throw new RangeError('too-large');
  const x = resize(normalize99(gray, invert), w, h, W, H);
  const t1 = performance.now();
  const net = await runTiled(x, W, H, run, 8, onProgress);
  const t2 = performance.now();
  const small = computeMasks(net.dy, net.dx, net.prob, W, H, {cellprobThreshold, flowThreshold});
  const labels = fillAndClean(smooth ? smoothLabels(small, net.prob, W, H, w, h, cellprobThreshold, sigma) : resizeLabels(small, W, H, w, h), w, h, 15);
  const t3 = performance.now();
  return {labels, n: labels.reduce((a, b) => Math.max(a, b), 0), size: [W, H], tiles: net.tiles, time: {prepare: t1 - t0, network: t2 - t1, masks: t3 - t2}};
}

// Cells within a drawn region (mask, same size as labels): pixels outside become 0, each cell keeps
// only its largest connected piece, cells under minPx pixels are dropped, and the rest are numbered 1…n.
export function clipToRegion(labels, mask, w, h, minPx){
  const n = w * h, out = new Int32Array(n), seen = new Uint8Array(n), best = new Map(), pieces = [], stack = [];
  for (let s = 0; s < n; s++) {
    const L = labels[s];
    if (!L || !mask[s] || seen[s]) continue;
    const px = []; seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % w; px.push(i);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) if (j >= 0 && !seen[j] && mask[j] && labels[j] === L) { seen[j] = 1; stack.push(j); }
    }
    pieces.push(px);
    const b = best.get(L);
    if (!b || px.length > b.length) best.set(L, px);
  }
  let next = 0;
  for (const [, px] of [...best].sort((a, b) => a[1][0] - b[1][0])) if (px.length >= minPx) { next++; for (const i of px) out[i] = next; }
  return {labels: out, n: next};
}
