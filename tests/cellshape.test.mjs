import test from 'node:test';
import assert from 'node:assert/strict';
import {measure, segment, polygonMask, polygonArea, splitCells, mergeCells, areAdjacent, classify, summarise, tracedPerimeter, absorbSlivers, drawCell, boxCountDimension, smoothOutlines, keepLargestPieces, autoSplit, thinLines, rankFilter} from '../src/lib/cellshape.js';
import {shapes, W, H} from './cellshape-shapes.mjs';

const close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const all = (w, h) => new Uint8Array(w * h).fill(1);
const byLabel = cells => Object.fromEntries(cells.map(c => [c.label, c]));

test('rectangle: every measure has its exact value', () => {
  const c = byLabel(measure(shapes(), all(W, H), W, H))[1];
  assert.equal(c.area, 360);
  close(c.perimeter, 84 - 4 * (2 - Math.SQRT2), 1e-9, 'perimeter (ImageJ traced perimeter)');
  close(c.aspect, 30 / 12, 1e-9, 'aspect ratio');
  close(c.major, Math.sqrt(4 * 360 / Math.PI * 2.5), 1e-9, 'major axis');
  close(c.major * c.minor * Math.PI / 4, 360, 1e-9, 'ellipse area equals cell area');
  close(c.angle, 0, 1e-9, 'angle');
  close(c.feret, Math.hypot(30, 12), 1e-9, 'Feret diameter');
  close(c.minFeret, 12, 1e-9, 'minimum Feret');
  close(c.solidity, 1, 1e-9, 'solidity');
  close(c.x, 25, 1e-9, 'centroid x'); close(c.y, 16, 1e-9, 'centroid y');
  close(c.pa, c.perimeter / 360, 1e-12, 'P/A');
});

test('fractal dimension: a smooth outline is close to 1; box counts follow ImageJ', () => {
  // a 200 × 200 square: its outline is a line, so counts fall as 1 / box size
  const w = 220, h = 220, labels = new Int32Array(w * h);
  for (let y = 10; y < 210; y++) for (let x = 10; x < 210; x++) labels[y * w + x] = 1;
  close(boxCountDimension(labels, w, h, 1, 10, 10, 209, 209), 1, 0.06, 'square');
  // a 4 × 4 square: outline 12 pixels; boxes of 2 → 4 (all hit), 3 → 4, 4 and larger → 1
  const small = new Int32Array(16).fill(1);
  const expected = (() => { const xs = [2, 3, 4, 6, 8, 12, 16, 32, 64].map(Math.log), ys = [4, 4, 1, 1, 1, 1, 1, 1, 1].map(Math.log);
    const mx = xs.reduce((a, b) => a + b) / 9, my = ys.reduce((a, b) => a + b) / 9;
    let sxy = 0, sxx = 0; xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; }); return -sxy / sxx; })();
  close(boxCountDimension(small, 4, 4, 1, 0, 0, 3, 3), expected, 1e-12, '4 × 4 square');
  // every test shape gets a value near 1 (box counting is size-dependent, so shapes are not compared)
  for (const c of measure(shapes(), all(W, H), W, H)) assert.ok(c.fractal > 0.7 && c.fractal < 1.5, `label ${c.label}: ${c.fractal}`);
});

test('rotated ellipse, disc and star have the expected shape', () => {
  const c = byLabel(measure(shapes(), all(W, H), W, H));
  close(c[2].angle, 30, 0.5, 'ellipse angle (counter-clockwise)');
  close(c[2].aspect, 40 / 15, 0.05, 'ellipse aspect ratio');
  close(c[2].area, Math.PI * 40 * 15, 20, 'ellipse area');
  close(c[3].area, Math.PI * 625, 20, 'disc area');
  assert.ok(c[3].aspect < 1.02 && c[3].circularity > 0.88 && c[3].solidity > 0.97, 'disc is round');
  close(c[3].feret, 50, 1.5, 'disc Feret'); close(c[3].minFeret, 50, 1.5, 'disc minimum Feret');
  assert.ok(c[4].solidity < 0.7 && c[4].circularity < 0.5, 'star is concave');
  assert.ok(c[5].solidity < 0.75, 'L shape is concave');
});

test('traced outlines enclose exactly the pixels of each cell', () => {
  for (const c of measure(shapes(), all(W, H), W, H)) assert.equal(polygonArea(c.outline), c.px, `label ${c.label}`);
});

test('scale converts lengths and areas to µm', () => {
  const c = byLabel(measure(shapes(), all(W, H), W, H, {scale: 0.5}))[1];
  assert.equal(c.area, 90);
  close(c.feret, Math.hypot(15, 6), 1e-9, 'Feret in µm');
  assert.equal(tracedPerimeter([[0, 0], [2, 0], [2, 2], [0, 2]]), 8 - 4 * (2 - Math.SQRT2));
});

test('region mask matches the polygon area; edge cells are flagged', () => {
  const poly = [[3.2, 4.7], [180.4, 20.1], [150.6, 140.3], [20.5, 120.9]];
  const mask = polygonMask(poly, 0, 0, 200, 160);
  close(mask.reduce((a, b) => a + b, 0), polygonArea(poly), polygonArea(poly) * 0.01, 'mask area');
  const labels = new Int32Array(200 * 160);
  for (let i = 0; i < labels.length; i++) labels[i] = mask[i] ? (i % 200 < 80 ? 1 : 2) : 0;
  for (let y = 60; y < 70; y++) for (let x = 90; x < 100; x++) labels[y * 200 + x] = 3;
  const c = byLabel(measure(labels, mask, 200, 160));
  assert.ok(c[1].edge && c[2].edge && !c[3].edge);
});

// A grid of 5 × 4 cells, 40 px apart, with 3-px bright walls and some noise.
function grid(){
  const w = 200, h = 160, img = new Float32Array(w * h);
  let seed = 1;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const wall = x % 40 < 3 || y % 40 < 3;
    img[y * w + x] = (wall ? 0.8 : 0.2) + (rand() - 0.5) * 0.2;
  }
  return {img, w, h};
}

test('segmentation finds one cell per compartment', () => {
  const {img, w, h} = grid();
  // leave out the outer wall row and column so every compartment is whole
  const mask = polygonMask([[3, 3], [200, 3], [200, 160], [3, 160]], 0, 0, w, h);
  const {labels} = segment(img, mask, w, h, {diameter: 40, split: 5});
  const cells = measure(labels, mask, w, h);
  assert.equal(cells.length, 20);
  for (const c of cells) assert.ok(c.area > 33 * 33 && c.area < 44 * 44, `area ${c.area}`);
});

test('faint walls on a bright background are still found (no rounding loss of the seeds)', () => {
  // 4 × 4 cells of 40 px with 3-px walls only 2 grey levels brighter than the inside
  const w = 163, h = 163, g = new Float32Array(w * h), mask = new Uint8Array(w * h).fill(1);
  for (const [base, wall] of [[200, 2], [150, 8], [240, 1]]) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = (base + (x % 40 < 3 || y % 40 < 3 ? wall : 0)) / 255;
    for (const split of [5, 9]) {
      const n = new Set(segment(g, mask, w, h, {diameter: 40, split, smooth: 0}).labels); n.delete(0);
      assert.equal(n.size, 16, `base ${base}, wall +${wall}, split ${split}`);
    }
  }
});

test('a cell can be split along a line and merged again', () => {
  const w = 60, h = 30, labels = new Int32Array(w * h);
  for (let y = 5; y < 25; y++) for (let x = 10; x < 50; x++) labels[y * w + x] = 1;
  const created = splitCells(labels, w, h, 30.5, 0, 30.5, 29, 2);
  assert.deepEqual(created, [[1, 2]]);
  const cells = byLabel(measure(labels, all(w, h), w, h));
  assert.equal(cells[1].area + cells[2].area, 800);
  assert.ok(Math.abs(cells[1].area - cells[2].area) <= 40); // the line itself (20 px) joins one side
  assert.ok(areAdjacent(labels, w, h, 1, 2));
  mergeCells(labels, 1, 2);
  assert.equal(measure(labels, all(w, h), w, h).length, 1);
});

test('only the chosen cell is cut when the line crosses its neighbour too', () => {
  const w = 60, h = 30, labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = x < 30 ? 1 : 2;
  assert.deepEqual(splitCells(labels, w, h, -1, 15.5, 61, 15.5, 3, 20, 1), [[1, 3]]);
  assert.deepEqual([...new Set(labels)].sort(), [1, 2, 3]);
  assert.equal(labels.filter(v => v === 2).length, 900);
});

// Three cells in a row (dark insides, bright walls) whose two inner walls are faint, all labelled as one cell.
function fusedRow(faint){
  const w = 140, h = 50, img = new Float32Array(w * h), labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x, outer = x < 5 || x >= 135 || y < 5 || y >= 45;
    const inner = (Math.abs(x - 50) < 2 || Math.abs(x - 90) < 2) && !outer;
    img[i] = outer ? 1 : inner ? faint : 0.1 + 0.02 * Math.sin(x * 0.7 + y);
    if (x >= 3 && x < 137 && y >= 3 && y < 47) labels[i] = 1;
  }
  return {w, h, img, labels};
}

test('clicking a fused cell splits it along its faint inner walls', () => {
  const {w, h, img, labels} = fusedRow(0.45);
  const created = autoSplit(labels, img, w, h, 1, 38, 2, 200);
  assert.equal(created.length, 2);
  const at = (x, y) => labels[y * w + x];
  assert.deepEqual(new Set([at(25, 25), at(70, 25), at(115, 25)]).size, 3);
  // the new boundaries lie on the faint walls
  for (const wall of [50, 90]) assert.notEqual(at(wall - 4, 25), at(wall + 4, 25));
  // a cell with no inner wall and a compact shape is left alone
  const one = new Int32Array(w * h), flat = new Float32Array(w * h).fill(0.1);
  for (let y = 10; y < 40; y++) for (let x = 55; x < 85; x++) one[y * w + x] = 1;
  assert.equal(autoSplit(one, flat, w, h, 1, 38, 2, 200).length, 0);
});

test('a line near a faint wall cuts along the wall, not along the line', () => {
  const {w, h, img, labels} = fusedRow(0.45);
  // a slanted line a few pixels off the wall at x = 50
  const created = splitCells(labels, w, h, 45, 0, 55, 50, 2, 100, 1, img, 8);
  assert.equal(created.length, 1);
  for (const y of [8, 25, 42]) { assert.notEqual(labels[y * w + 47], labels[y * w + 53], `row ${y}`); assert.equal(labels[y * w + 46], labels[y * w + 30]); assert.equal(labels[y * w + 54], labels[y * w + 70]); }
});

test('thin-line filter keeps cell walls and removes broad stained bands', () => {
  const w = 160, h = 20, g = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) g[y * w + x] = x >= 49 && x <= 51 ? 1 : x >= 100 && x < 130 ? 0.6 : 0.1;
  const r = rankFilter(g, w, h, 2, true);
  assert.equal(r[10 * w + 47], 1); close(r[10 * w + 46], 0.1, 1e-6, 'outside the window');
  const t = thinLines(g, w, h, 4);
  close(t[10 * w + 50], 0.9, 1e-6, 'wall kept');
  for (const x of [105, 115, 125, 20]) close(t[10 * w + x], 0, 1e-6, `band or background at x = ${x}`);
});

test('slivers join the neighbour they share the longest border with', () => {
  const w = 10, h = 10, labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = x < 5 ? 1 : 2;
  labels[4 * w + 4] = 3; labels[4 * w + 5] = 3; // two pixels: three sides touch 1 or 2 each, tie broken by first seen
  labels[9 * w + 9] = 4;                       // corner pixel inside 2
  absorbSlivers(labels, w, h, 4);
  assert.deepEqual([...new Set(labels)].sort(), [1, 2]);
  assert.equal(labels[9 * w + 9], 2);
});

test('a drawn outline becomes a new cell; cut-off pieces are tidied', () => {
  const w = 40, h = 20, labels = new Int32Array(w * h).fill(1), inside = new Uint8Array(w * h);
  // a band across the whole height splits cell 1 into a left part (10 columns) and a right part (25)
  for (let y = 0; y < h; y++) for (let x = 10; x < 15; x++) inside[y * w + x] = 1;
  // and a 1-pixel corner piece cut off by a notch
  labels[0] = 1;
  const next = drawCell(labels, new Uint8Array(w * h).fill(1), w, h, inside, 7, 20);
  assert.equal(next, 9);
  const count = L => labels.filter(v => v === L).length;
  assert.equal(count(7), 100); assert.equal(count(1), 500); assert.equal(count(8), 200);
});

test('an outline drawn across a gap in the region keeps only its largest piece', () => {
  // a U-shaped region: the outline spans both arms (6 × 6 left, 6 × 10 right)
  const w = 30, h = 20, mask = new Uint8Array(w * h), labels = new Int32Array(w * h), inside = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = x < 10 || x >= 20 || y >= 15 ? 1 : 0;
  for (let y = 2; y < 8; y++) for (let x = 4; x < 30; x++) inside[y * w + x] = 1;
  labels[2 * w + 4] = 3;
  drawCell(labels, mask, w, h, inside, 1, 20);
  assert.equal(labels.filter(v => v === 1).length, 60);
  assert.equal(labels[2 * w + 4], 3);
});

test('cells cut through a wall face (bright areas) are found when asked', () => {
  // dark compartments 60 px apart with bright walls; one compartment shows a wall face instead of a
  // dark interior: evenly bright (plateau) or a soft bright patch (bump)
  const P = 60, w = P * 5, h = P * 4;
  const mask = polygonMask([[3, 3], [w, 3], [w, h], [3, h]], 0, 0, w, h);
  const centre = Math.round(1.5 * P) * w + Math.round(2.5 * P);
  for (const kind of ['plateau', 'bump']) {
    const img = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const wall = x % P < 3 || y % P < 3, inFace = x >= 2 * P + 3 && x < 3 * P && y >= P + 3 && y < 2 * P;
      const face = kind === 'plateau' ? (inFace ? 0.4 : 0) : 0.45 * Math.exp(-(((x - 2.5 * P) / 22) ** 2 + ((y - 1.5 * P) / 14) ** 2) / 2);
      img[y * w + x] = wall ? 0.8 : 0.2 + face;
    }
    const off = segment(img, mask, w, h, {diameter: P, split: 5});
    const on = segment(img, mask, w, h, {diameter: P, split: 5, faces: true});
    assert.equal(off.faces, 0, kind);
    assert.ok(measure(off.labels, mask, w, h).length < 20, `${kind}: without the option the face is absorbed`);
    assert.equal(on.faces, 1, kind);
    assert.equal(measure(on.labels, mask, w, h).length, 20, kind);
    const c = byLabel(measure(on.labels, mask, w, h))[on.labels[centre]];
    assert.ok(c.area > 1200 && c.area < 63 * 63, `${kind} face area ${c.area}`);
  }
});

test('outline smoothing straightens a jagged border without losing cells', () => {
  // two cells meeting along a vertical border with single-pixel teeth every other row
  const w = 40, h = 40, labels = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) labels[y * w + x] = x < 20 + (y % 2 ? 2 : 0) ? 1 : 2;
  const mask = new Uint8Array(w * h).fill(1);
  const jaggedEdges = l => { let e = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w - 1; x++) if (l[y * w + x] !== l[y * w + x + 1]) e++; for (let y = 0; y < h - 1; y++) for (let x = 0; x < w; x++) if (l[y * w + x] !== l[(y + 1) * w + x]) e++; return e; };
  const out = smoothOutlines(labels, mask, w, h, 3);
  assert.ok(jaggedEdges(out) < jaggedEdges(labels) / 2, `${jaggedEdges(out)} vs ${jaggedEdges(labels)}`);
  assert.deepEqual([...new Set(out)].sort(), [1, 2]);
  assert.strictEqual(smoothOutlines(labels, mask, w, h, 0), labels);
});

test('cells keep only their largest piece', () => {
  const w = 10, h = 3, labels = new Int32Array([
    1, 1, 1, 2, 2, 2, 2, 1, 2, 2,
    1, 1, 1, 2, 2, 2, 2, 2, 2, 2,
    1, 1, 1, 2, 2, 2, 2, 2, 2, 2]);
  keepLargestPieces(labels, w, h);
  assert.equal(labels[7], 2);
  assert.equal(labels.filter(v => v === 1).length, 9);
  // a piece with no other cell beside it is dropped
  const apart = new Int32Array([3, 3, 3, 0, 0, 3, 0, 0, 0, 0]);
  keepLargestPieces(apart, 10, 1);
  assert.deepEqual([...apart], [3, 3, 3, 0, 0, 0, 0, 0, 0, 0]);
});

test('classification and summary', () => {
  const cells = [
    {label: 1, area: 100, edge: false}, {label: 2, area: 300, edge: false}, {label: 3, area: 5, edge: false},
    {label: 4, area: 100, edge: true}, {label: 5, area: 400, edge: false}, {label: 6, area: 900, edge: true},
    {label: 7, area: 50, edge: true},
  ];
  classify(cells, {minArea: 10, excludeEdge: true}, {5: 'space', 7: 'space'});
  assert.deepEqual(cells.map(c => c.status), ['ok', 'ok', 'small', 'edge', 'space', 'edge', 'space']);
  // the whole tissue is enclosed: cut cells belong to the neighbouring tissue
  const s = summarise(cells, 4000);
  assert.equal(s.count, 2); assert.equal(s.whole, 2); assert.equal(s.cut, 2); assert.equal(s.measured, 2);
  assert.equal(s.tissueArea, 805);             // 100 + 300 + 5 + 400: compartments not touching the edge
  assert.equal(s.density, 2 / 805 * 1e6);
  assert.equal(s.spaceFraction, 400 / 805);
  assert.equal(s.area.mean, 200); close(s.area.sd, Math.SQRT2 * 100, 1e-9, 'sd');
  // a sample within the tissue: cut cells count as 100 / 200 = 0.5 and min(1, 900 / 200) = 1
  const p = summarise(cells, 4000, 'part');
  assert.equal(p.count, 3.5); assert.equal(p.tissueArea, 4000);
  assert.equal(p.density, 3.5 / 4000 * 1e6); assert.equal(p.spaceFraction, 450 / 4000);
  // with edge cells measured too, the count still treats them as cut
  classify(cells, {minArea: 10, excludeEdge: false}, {5: 'space', 7: 'space'});
  assert.equal(summarise(cells, 4000).measured, 4); assert.equal(summarise(cells, 4000).count, 2);
  // no whole cells in a sample: each cut cell counts as one half
  assert.equal(summarise([{area: 50, edge: true, status: 'edge'}], 1000, 'part').count, 0.5);
  // a cell with only a sliver inside the region is still a cut cell (it counts by that fraction)
  const sliver = classify([{label: 1, area: 100, edge: false}, {label: 2, area: 5, edge: true}], {minArea: 10});
  assert.deepEqual(sliver.map(c => c.status), ['ok', 'edge']);
  assert.equal(summarise(sliver, 1000, 'part').count, 1.05);
});
