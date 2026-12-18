// Finds a horizontal scale bar burned into a microscope image (no DOM; shared with the tests).
// A scale bar is a straight, thin line of one flat colour that stands out from what lies just above and
// below it. Steps:
// 1. In every row, runs of pixels with the same colour as the run's first pixel (summed RGB difference
//    up to 24) and at least 2% of the image width long (20 pixels at least) are collected.
// 2. Runs in consecutive rows with the same ends (within 2 pixels) and colour are stacked into bands.
// 3. A band is a bar if it is thin (at most 12% of its length, and at most 40 pixels) and the rows just
//    above and below it differ clearly from its colour (summed RGB difference above 90) over at least
//    80% of its middle part (the ends are skipped, as many bars have end ticks).
// 4. A band with another such band right above or below it, lying within its ends and with the band's
//    colour again on its far side, is the edge of a box drawn behind the bar, not the bar itself.
// The longest remaining band is returned as {x0, x1, y0, y1, length} (length = x1 − x0 + 1 pixels), or null.
const same = (a, i, j, tol) => Math.abs(a[i] - a[j]) + Math.abs(a[i + 1] - a[j + 1]) + Math.abs(a[i + 2] - a[j + 2]) <= tol;

export function detectScaleBar(rgba, w, h){
  const tol = 24, minLen = Math.max(20, Math.round(0.02 * w)), maxLen = Math.round(0.8 * w);
  let open = [], bands = [];
  for (let y = 0; y < h; y++) {
    const runs = [];
    for (let x = 0; x < w;) {
      const s = (y * w + x) * 4;
      let e = x + 1;
      while (e < w && same(rgba, s, (y * w + e) * 4, tol)) e++;
      if (e - x >= minLen && e - x <= maxLen) runs.push({x0: x, x1: e - 1, c: s});
      x = e;
    }
    const next = [];
    for (const r of runs) {
      const b = open.find(b => Math.abs(b.x0 - r.x0) <= 2 && Math.abs(b.x1 - r.x1) <= 2 && same(rgba, b.c, r.c, tol));
      if (b) { b.y1 = y; b.x0 = Math.min(b.x0, r.x0); b.x1 = Math.max(b.x1, r.x1); next.push(b); }
      else { const nb = {x0: r.x0, x1: r.x1, y0: y, y1: y, c: r.c}; bands.push(nb); next.push(nb); }
    }
    open = next;
  }
  const bars = [];
  for (const b of bands) {
    const length = b.x1 - b.x0 + 1, thick = b.y1 - b.y0 + 1;
    if (thick > Math.min(40, Math.max(2, 0.12 * length))) continue;
    const a = Math.round(b.x0 + 0.1 * length), z = Math.round(b.x1 - 0.1 * length);
    let ok = true;
    for (const y of [b.y0 - 2, b.y1 + 2]) {
      if (y < 0 || y >= h) continue;   // a bar may touch the image edge on one side
      let differ = 0;
      for (let x = a; x <= z; x++) {
        const i = (y * w + x) * 4;
        if (Math.abs(rgba[i] - rgba[b.c]) + Math.abs(rgba[i + 1] - rgba[b.c + 1]) + Math.abs(rgba[i + 2] - rgba[b.c + 2]) > 90) differ++;
      }
      if (differ < 0.8 * (z - a + 1)) { ok = false; break; }
    }
    if (ok && b.y0 >= 2 || ok && b.y1 < h - 2) bars.push({x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1, length, c: b.c});
  }
  // the box shows again on the far side of the bar
  const boxBeyond = (a, b) => {
    const y = b.y0 > a.y1 ? b.y1 + 1 : b.y0 - 1, l = b.x1 - b.x0 + 1, x0 = Math.round(b.x0 + 0.1 * l), x1 = Math.round(b.x1 - 0.1 * l);
    if (y < 0 || y >= h) return false;
    let k = 0;
    for (let x = x0; x <= x1; x++) if (same(rgba, a.c, (y * w + x) * 4, tol)) k++;
    return k >= 0.8 * (x1 - x0 + 1);
  };
  const boxEdge = a => bars.some(b => b !== a && b.x0 > a.x0 + 2 && b.x1 < a.x1 - 2 && (b.y0 - a.y1 >= 1 && b.y0 - a.y1 <= 3 || a.y0 - b.y1 >= 1 && a.y0 - b.y1 <= 3) && boxBeyond(a, b));
  let best = null;
  for (const b of bars) if (!boxEdge(b) && (!best || b.length > best.length)) best = b;
  return best && {x0: best.x0, x1: best.x1, y0: best.y0, y1: best.y1, length: best.length};
}
