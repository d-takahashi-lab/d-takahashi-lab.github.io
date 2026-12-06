/* Reference sequences and in silico PCR.

   The reference (a CDS or transcript FASTA of any species, supplied by the user) is kept as one byte
   per base, so a search is a single pass over a typed array. Primers are not compared with every
   position: a short stretch that matches exactly (the seed) points at the places worth looking at,
   and only there is the whole primer counted. That keeps a search over tens of thousands of
   sequences fast while still finding every site within the mismatch limits — a site with at most
   `maxMismatches` mismatches over a primer of length L always contains an exact stretch of at least
   floor((L - maxMismatches) / (maxMismatches + 1)) bases, which is longer than the seed used here.

   Ported from the qPCR Primer Designer of the laboratory site, which does the same thing for qPCR
   primers. No DOM here, so it runs in node and in a Web Worker alike. */

import {reverseComplement, cleanSequence} from './sequence.js';

const CODE = (() => {
  const table = new Uint8Array(128).fill(4);
  'ACGT'.split('').forEach((c, i) => {
    table[c.charCodeAt(0)] = i;
    table[c.toLowerCase().charCodeAt(0)] = i;
  });
  return table;
})();
export const BASES = 'ACGTN';

const encode = s => Uint8Array.from(s, c => (c.charCodeAt(0) < 128 ? CODE[c.charCodeAt(0)] : 4));

export const SEARCH_DEFAULTS = {
  /* How a site is judged. A primer is taken to prime at a place when it has no more than
     `maxMismatches` mismatches in all, and no more than `maxEndMismatches` within the last
     `endWindow` bases at its 3' end: a mismatch close to the 3' end stops the polymerase far more
     effectively than one further back, which is why the two are counted separately. */
  maxMismatches: 4,
  endWindow: 5,
  maxEndMismatches: 1,
  seed: 9,
  // what counts as a product
  minProduct: 50,
  maxProduct: 5000,
  maxProducts: 200,
};

/* Reads FASTA a piece at a time, so a large file can be read while it is still being read off disk.
   push(text) may be called with any pieces of the file; finish() returns {seq, entries}. */
export function referenceBuilder({name = ''} = {}){
  let seq = new Uint8Array(1 << 20);
  let at = 0, current = null, rest = '';
  const grow = need => {
    if (at + need <= seq.length) return;
    let size = seq.length;
    while (size < at + need) size *= 2;
    const bigger = new Uint8Array(size);
    bigger.set(seq.subarray(0, at));
    seq = bigger;
  };
  const entries = [];
  const endEntry = () => {
    if (!current) return;
    current.length = at - current.start;
    if (!current.length) entries.pop();
  };
  const startEntry = text => {
    endEntry();
    const line = text.trim();
    current = {id: line.split(/\s+/)[0] || '', description: line, start: at, length: 0};
    entries.push(current);
  };
  const bases = text => {
    grow(text.length);
    for (let i = 0; i < text.length; i++){
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9) continue;
      if (!current) startEntry(name || 'sequence');
      seq[at++] = c < 128 ? CODE[c] : 4;
    }
  };
  return {
    push(text){
      let data = rest + text;
      rest = '';
      let from = 0;
      for (;;){
        const nl = data.indexOf('\n', from);
        if (nl < 0){ rest = data.slice(from); return; }
        let line = data.slice(from, nl);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        from = nl + 1;
        if (line.startsWith('>')) startEntry(line.slice(1));
        else bases(line);
      }
    },
    finish(){
      if (rest){
        const line = rest.endsWith('\r') ? rest.slice(0, -1) : rest;
        if (line.startsWith('>')) startEntry(line.slice(1));
        else bases(line);
        rest = '';
      }
      endEntry();
      return {seq: seq.subarray(0, at), entries, name, bases: at};
    },
    get bases(){ return at; },
    get sequences(){ return entries.length; },
  };
}

// FASTA text (one or more sequences) to {seq, entries}.
export function encodeReference(text, options = {}){
  const builder = referenceBuilder(options);
  builder.push(text);
  return builder.finish();
}

/* A reference small enough to keep in the browser (IndexedDB refuses very large values): the bases as
   their own array, and the names and positions as a few compact pieces. Only the first word of each
   header (the id) is kept; the rest of the header is not needed once the search is over. */
export function packReference(reference){
  const {seq, entries, name} = reference;
  const starts = new Int32Array(entries.length), lengths = new Int32Array(entries.length);
  entries.forEach((e, i) => { starts[i] = e.start; lengths[i] = e.length; });
  // slice, not subarray: the array keeps a buffer that is larger than the sequence
  return {version: 1, name, seq: seq.slice(), ids: entries.map(e => e.id).join('\n'), starts, lengths};
}

export function unpackReference(packed){
  if (!packed || packed.version !== 1 || !packed.seq) return null;
  const entries = packed.ids.split('\n').map((id, i) => ({
    id, description: id, start: packed.starts[i], length: packed.lengths[i],
  }));
  return {seq: packed.seq, entries, name: packed.name};
}

// Index of the entry a position belongs to, or -1.
export function entryAt(entries, position){
  let lo = 0, hi = entries.length - 1;
  while (lo <= hi){
    const mid = (lo + hi) >> 1, e = entries[mid];
    if (position < e.start) hi = mid - 1;
    else if (position >= e.start + e.length) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/* The places a primer can anneal, on either strand of the reference.
   For every primer two queries are searched on the plus strand: the primer itself (it then anneals to
   the minus strand and extends towards higher positions, dir 1) and its reverse complement (it anneals
   to the plus strand and extends towards lower positions, dir −1).
   Returns [{primer, dir, entry, start, end, mismatches, endMismatches, mismatchAt}], where start..end
   is the place on the plus strand. */
export function findSites(reference, primers, options = {}){
  const o = {...SEARCH_DEFAULTS, ...options};
  const {seq, entries} = reference;
  const k = o.seed;
  const mask = 4 ** k - 1;
  const queries = [];
  primers.forEach((primer, index) => {
    const clean = cleanSequence(primer).sequence;
    if (clean.length < k) return;
    queries.push({index, dir: 1, text: encode(clean), length: clean.length});
    queries.push({index, dir: -1, text: encode(reverseComplement(clean)), length: clean.length});
  });
  // seed → the queries that contain it, and where
  const seeds = new Map();
  queries.forEach((q, qi) => {
    let code = 0, valid = 0;
    for (let i = 0; i < q.length; i++){
      const c = q.text[i];
      if (c > 3){ valid = 0; code = 0; continue; }
      code = ((code * 4) + c) % (mask + 1);
      if (++valid >= k){
        const offset = i - k + 1;
        const list = seeds.get(code);
        if (list) list.push(qi, offset); else seeds.set(code, [qi, offset]);
      }
    }
  });
  const sites = [];
  if (!seeds.size) return sites;
  // A flag per possible seed, so that most positions of the reference are passed over without a lookup.
  const present = mask < 1 << 26 ? new Uint8Array(mask + 1) : null;
  if (present) for (const code of seeds.keys()) present[code] = 1;
  const seen = new Set();
  let code = 0, valid = 0;
  for (let i = 0; i < seq.length; i++){
    const c = seq[i];
    if (c > 3){ valid = 0; code = 0; continue; }
    code = ((code * 4) + c) % (mask + 1);
    if (++valid < k) continue;
    if (present && !present[code]) continue;
    const list = seeds.get(code);
    if (!list) continue;
    for (let n = 0; n < list.length; n += 2){
      const q = queries[list[n]], start = i - k + 1 - list[n + 1];
      const key = start * queries.length + list[n];
      if (seen.has(key)) continue;
      seen.add(key);
      const site = evaluate(seq, entries, q, start, o);
      if (site) sites.push(site);
    }
  }
  sites.sort((a, b) => a.start - b.start);
  return sites;
}

function evaluate(seq, entries, q, start, o){
  const end = start + q.length - 1;
  if (start < 0 || end >= seq.length) return null;
  const index = entryAt(entries, start);
  if (index < 0) return null;
  const entry = entries[index];
  if (start < entry.start || end >= entry.start + entry.length) return null;
  let mismatches = 0, endMismatches = 0;
  const mismatchAt = []; // positions in the primer, counted from its 5' end
  for (let i = 0; i < q.length; i++){
    const a = q.text[i], b = seq[start + i];
    if (a === b && a < 4) continue;
    mismatches++;
    // where this is in the primer itself, and how far from its 3' end
    const inPrimer = q.dir === 1 ? i : q.length - 1 - i;
    mismatchAt.push(inPrimer);
    if (q.length - 1 - inPrimer < o.endWindow) endMismatches++;
    if (mismatches > o.maxMismatches || endMismatches > o.maxEndMismatches) return null;
  }
  mismatchAt.sort((a, b) => a - b);
  return {primer: q.index, dir: q.dir, entry: index, start, end, mismatches, endMismatches, mismatchAt};
}

/* Products a pair of primers would make in the reference: a site reading towards higher positions and
   one reading back, in the same sequence, the right distance apart.
   `primers` is a flat list in pairs: [forward0, reverse0, forward1, reverse1, ...]. */
export function findProducts(reference, primers, options = {}){
  const o = {...SEARCH_DEFAULTS, ...options};
  const sites = findSites(reference, primers, o);
  const forward = new Map(); // entry → sites reading towards higher positions
  for (const s of sites){
    if (s.dir !== 1) continue;
    const list = forward.get(s.entry);
    if (list) list.push(s); else forward.set(s.entry, [s]);
  }
  const products = [];
  // The limit is per pair, so that looking at many pairs at once gives each of them the same answer
  // as looking at it on its own.
  const counts = [], truncatedPairs = [];
  for (const s of sites){
    if (s.dir !== -1) continue;
    const pair = s.primer >> 1;
    for (const f of forward.get(s.entry) || []){
      if ((f.primer >> 1) !== pair) continue;
      if (f.start > s.end || f.end > s.end) continue;
      const size = s.end - f.start + 1;
      if (size < o.minProduct || size > o.maxProduct) continue;
      if ((counts[pair] || 0) >= o.maxProducts){ truncatedPairs[pair] = true; continue; }
      counts[pair] = (counts[pair] || 0) + 1;
      products.push({entry: s.entry, pair, forward: f, reverse: s, start: f.start, end: s.end, size});
    }
  }
  products.sort((a, b) => a.size - b.size);
  return {products, sites, truncated: truncatedPairs.some(Boolean), truncatedPairs, settings: o};
}

/* The primer written over the place it binds, for display: three lines of the same length, with the
   primer 5'->3', a bar where the bases pair and the reference in the primer's own direction. */
export function alignment(reference, site, primer){
  const text = cleanSequence(primer).sequence;
  const target = [];
  for (let i = 0; i < site.end - site.start + 1; i++) target.push(BASES[reference.seq[site.start + i]]);
  const onPrimer = site.dir === 1 ? target.join('') : reverseComplement(target.join(''));
  const marks = Array.from(text, (c, i) => (c === onPrimer[i] ? '|' : ' ')).join('');
  return {primer: text, marks, reference: onPrimer, mismatchAt: site.mismatchAt};
}

// Where a site lies inside its own sequence (1-based, in the direction the primer reads).
export function sitePosition(reference, site){
  const entry = reference.entries[site.entry];
  return {
    id: entry.id,
    description: entry.description,
    from: site.start - entry.start + 1,
    to: site.end - entry.start + 1,
    strand: site.dir === 1 ? '+' : '-',
  };
}
