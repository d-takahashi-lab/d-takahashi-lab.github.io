// qPCR Primer Designer: primer pairs for SYBR Green quantitative PCR, and a check of what else they
// would amplify in a reference set of sequences (as Primer-BLAST does with BLAST). No DOM here.
// Primer3 picks the primers; this file prepares the template and the exon junctions, and runs the
// in silico PCR against the reference.
import {runPrimer3, pairs} from './primer3.js';
import {reverseComplement, cleanSequence, parseFasta} from './sequence.js';

export {reverseComplement, cleanSequence, parseFasta};

export const VERSION = '1.0';

/* Defaults for SYBR Green qPCR. They follow the settings of NCBI Primer-BLAST as it is used in this
   laboratory, so that the primers come out like the ones designed there:
     product 80–150 bp, Tm 61–67 °C (optimum 64, at most 2 °C apart), GC 45–60%, GC clamp 1,
     at most 3 of the same base in a row, length 17–28 nt, primer must span an exon junction
     (at least 7 bases on its 5' side and 4–8 on its 3' side), product Tm 75–95 °C,
     self and pair complementarity by the old alignment model (8 / 3), 3' end stability at most 9,
     at most 5 G or C in the last 5 bases.
   Everything except `junction`, `junctionMax3` and `count` goes to Primer3. */
export const DEFAULTS = {
  minSize: 17, optSize: 23, maxSize: 28,
  minTm: 61, optTm: 64, maxTm: 67, maxTmDiff: 2,
  minGc: 45, maxGc: 60, gcClamp: 1,
  minProduct: 80, maxProduct: 150,
  maxPolyX: 3,
  productMinTm: 75, productMaxTm: 95,
  maxEndStability: 9, maxEndGc: 5,
  maxSelfAny: 8, maxSelfEnd: 3, maxPairAny: 8, maxPairEnd: 3,
  // Reaction, as shown by Primer-BLAST: 50 mM monovalent, 1.5 mM divalent, 0.6 mM dNTP, 50 nM oligo,
  // melting temperature and salt correction after SantaLucia (1998).
  monovalent: 50, divalent: 1.5, dntp: 0.6, oligo: 50,
  // 'span': a primer lies across an exon junction; 'flank': the product spans at least one intron
  // (the primers are in different exons); 'any': no constraint. Both of the first two make products
  // from contaminating genomic DNA either fail or come out longer.
  junction: 'flank',
  junction5: 7, junction3: 4, junctionMax3: 8,
  count: 20,
};

/* How the specificity check searches the reference. A site is found when it shares an exact stretch of
   `seed` bases with the primer; mismatches are then counted over the whole primer. A primer at least twice
   the seed long (18 bases with the default) therefore still matches with one mismatch anywhere in it, and
   most sites with more; a primer shorter than that can miss a mismatch in its middle. A smaller seed finds
   more sites, a larger one searches faster. */
/* Specificity, in the terms Primer-BLAST uses: a primer may bind a sequence it was not designed for
   unless it has at least `minMismatch` mismatches to it, of which at least `minEndMismatch` lie in the
   last `endWindow` bases; places with `ignoreMismatch` or more mismatches are taken not to bind at all.
   A product is a risk when neither primer has enough mismatches. */
export const SEARCH_DEFAULTS = {
  seed: 9,
  ignoreMismatch: 6,
  minMismatch: 2,
  endWindow: 5,
  minEndMismatch: 2,
  minProduct: 50,
  maxProduct: 4000,
  maxProducts: 200,
  // Primer-BLAST's "allow primer to amplify mRNA splice variants", off by default: other transcripts
  // of the same gene then count as sequences the primers should not amplify.
  spliceVariants: false,
};

/* ---------- Ensembl (TAIR10, Araport11 annotation) ---------- */
export const ENSEMBL = 'https://rest.ensembl.org';
export const geneUrl = id => `${ENSEMBL}/lookup/id/${id}?expand=1;content-type=application/json`;
export const cdnaUrl = id => `${ENSEMBL}/sequence/id/${id}?type=cdna;content-type=application/json`;
// All cDNA of one species, from the Ensembl Plants/Ensembl file server (gzip, CORS allowed).
export const CDNA_FILES = [
  {
    species: 'arabidopsis_thaliana',
    name: 'Arabidopsis thaliana (TAIR10)',
    url: 'https://ftp.ensemblgenomes.ebi.ac.uk/pub/plants/current/fasta/arabidopsis_thaliana/cdna/Arabidopsis_thaliana.TAIR10.cdna.all.fa.gz',
    size: 20 * 1024 * 1024,
  },
];

// "AT1G01010", "At1g01010.1", or a gene name as it is written in Ensembl.
export function parseGeneId(text){
  const t = text.trim();
  if (!t) return null;
  const agi = t.match(/^(AT[1-5CM]G\d{5})(?:\.(\d+))?$/i);
  if (agi) return {gene: agi[1].toUpperCase(), transcript: agi[2] ? `${agi[1].toUpperCase()}.${agi[2]}` : ''};
  if (/^[A-Za-z0-9._-]{2,40}$/.test(t)) return {gene: t, transcript: ''};
  return null;
}

// The transcripts of a gene from Ensembl's lookup?expand=1, each with its exons in transcription order.
export function transcriptModels(gene){
  const list = (gene?.Transcript || []).map(t => {
    const exons = (t.Exon || [])
      .map(({id, start, end}) => ({id, start, end, length: end - start + 1}))
      .sort((a, b) => (t.strand === -1 ? b.start - a.start : a.start - b.start));
    return {
      id: t.id,
      name: t.display_name && t.display_name !== t.id ? t.display_name : '',
      biotype: t.biotype,
      canonical: Boolean(t.is_canonical),
      strand: t.strand,
      exons,
      length: exons.reduce((n, e) => n + e.length, 0),
    };
  });
  list.sort((a, b) => Number(b.canonical) - Number(a.canonical) || a.id.localeCompare(b.id));
  return {
    id: gene?.id || '',
    name: gene?.display_name && gene.display_name !== gene?.id ? gene.display_name : '',
    description: gene?.description || '',
    biotype: gene?.biotype || '',
    chromosome: gene?.seq_region_name || '',
    strand: gene?.strand,
    transcripts: list,
  };
}

// Positions in the cDNA of the last base of each exon but the last (0-based), i.e. the exon junctions.
export function junctionsOf(exons){
  const out = [];
  let at = 0;
  for (const e of exons.slice(0, -1)){
    at += e.length;
    out.push(at - 1);
  }
  return out;
}

/* ---------- Design ---------- */
export function checkSettings(s){
  const bad = [];
  if (!(s.minSize <= s.optSize && s.optSize <= s.maxSize && s.minSize >= 10 && s.maxSize <= 36)) bad.push('size');
  if (!(s.minTm <= s.optTm && s.optTm <= s.maxTm)) bad.push('tm');
  if (!(s.minGc >= 0 && s.minGc <= s.maxGc && s.maxGc <= 100)) bad.push('gc');
  if (!(s.minProduct >= 40 && s.minProduct <= s.maxProduct)) bad.push('product');
  if (!(s.productMinTm <= s.productMaxTm)) bad.push('product-tm');
  if (!(s.count >= 1 && s.count <= 20)) bad.push('count');
  return bad;
}

// Primer3 settings. `junctions` are positions in the template as returned by junctionsOf().
export function primer3Tags(template, junctions, s){
  const tags = {
    SEQUENCE_ID: 'qpcr',
    SEQUENCE_TEMPLATE: template,
    PRIMER_TASK: 'generic',
    PRIMER_PICK_LEFT_PRIMER: 1,
    PRIMER_PICK_INTERNAL_OLIGO: 0,
    PRIMER_PICK_RIGHT_PRIMER: 1,
    PRIMER_NUM_RETURN: s.count,
    PRIMER_MIN_SIZE: s.minSize, PRIMER_OPT_SIZE: s.optSize, PRIMER_MAX_SIZE: s.maxSize,
    PRIMER_MIN_TM: s.minTm, PRIMER_OPT_TM: s.optTm, PRIMER_MAX_TM: s.maxTm,
    PRIMER_PAIR_MAX_DIFF_TM: s.maxTmDiff,
    PRIMER_MIN_GC: s.minGc, PRIMER_MAX_GC: s.maxGc, PRIMER_GC_CLAMP: s.gcClamp,
    PRIMER_MAX_POLY_X: s.maxPolyX,
    PRIMER_PRODUCT_SIZE_RANGE: `${s.minProduct}-${s.maxProduct}`,
    PRIMER_PRODUCT_MIN_TM: s.productMinTm, PRIMER_PRODUCT_MAX_TM: s.productMaxTm,
    PRIMER_MAX_END_STABILITY: s.maxEndStability,
    PRIMER_MAX_END_GC: s.maxEndGc,
    // the alignment model Primer-BLAST uses by default (not the thermodynamic one)
    PRIMER_THERMODYNAMIC_OLIGO_ALIGNMENT: 0,
    PRIMER_MAX_SELF_ANY: s.maxSelfAny, PRIMER_MAX_SELF_END: s.maxSelfEnd,
    PRIMER_PAIR_MAX_COMPL_ANY: s.maxPairAny, PRIMER_PAIR_MAX_COMPL_END: s.maxPairEnd,
    PRIMER_SALT_MONOVALENT: s.monovalent, PRIMER_SALT_DIVALENT: s.divalent,
    PRIMER_DNTP_CONC: s.dntp, PRIMER_DNA_CONC: s.oligo,
    PRIMER_TM_FORMULA: 1, PRIMER_SALT_CORRECTIONS: 1,
    PRIMER_EXPLAIN_FLAG: 1,
  };
  if (s.junction === 'span' && junctions.length){
    tags.SEQUENCE_OVERLAP_JUNCTION_LIST = junctions.join(' ');
    tags.PRIMER_MIN_5_PRIME_OVERLAP_OF_JUNCTION = s.junction5;
    tags.PRIMER_MIN_3_PRIME_OVERLAP_OF_JUNCTION = s.junction3;
    // Primer3 has no maximum; pairs that go too far past the junction are dropped after it has run.
  }
  if (s.junction === 'flank' && junctions.length){
    // One ok-region per junction: the left primer before it, the right primer after it, so that the
    // product contains the junction and therefore an intron in genomic DNA.
    tags.SEQUENCE_PRIMER_PAIR_OK_REGION_LIST = junctions
      .map(j => `0,${j + 1},${j + 1},${template.length - j - 1}`)
      .join(';');
  }
  return tags;
}

// Picks primer pairs on one transcript. Positions are 0-based indexes of the template; for each primer,
// start..end covers the bases it anneals to.
export async function design({template, junctions = [], settings = {}}){
  const s = {...DEFAULTS, ...settings};
  const bad = checkSettings(s);
  if (bad.length) return {error: 'settings', fields: bad};
  if (!template || template.length < s.minProduct) return {error: 'short'};
  if (s.junction !== 'any' && !junctions.length) return {error: 'single-exon'};
  // In 'span' mode some of what Primer3 returns is dropped below, so ask for more than are wanted.
  const asked = s.junction === 'span' ? Math.min(100, s.count * 3) : s.count;
  const {tags: out} = await runPrimer3(primer3Tags(template, junctions, {...s, count: asked}));
  if (out.PRIMER_ERROR) return {error: 'primer3', message: out.PRIMER_ERROR};
  const found = pairs(out).map(p => {
    const left = {...p.left, start: p.left.position, end: p.left.position + p.left.length - 1};
    const right = {...p.right, start: p.right.position - p.right.length + 1, end: p.right.position};
    const spanned = junctions.filter(j => j >= left.start && j < right.end);
    const across = [junctionOverlap(left, 1, junctions), junctionOverlap(right, -1, junctions)].filter(Boolean);
    return {
      ...p, left, right,
      product: {start: left.start, end: right.end},
      // junctions inside the product, and how far a primer reaches on either side of the one it covers
      junctions: spanned,
      across,
      junctionsInPrimers: across.map(a => a.junction),
    };
  });
  // Primer-BLAST's "max 3' match": a primer must not reach too far past the junction towards its 3' end.
  const kept = s.junction === 'span'
    ? found.filter(p => p.across.length && p.across.every(a => a.three <= s.junctionMax3))
    : found;
  return {
    pairs: kept.slice(0, s.count),
    explain: {left: out.PRIMER_LEFT_EXPLAIN, right: out.PRIMER_RIGHT_EXPLAIN, pair: out.PRIMER_PAIR_EXPLAIN},
    settings: s,
  };
}

/* How far a primer reaches on each side of the exon junction it lies across, counted in the primer's
   own direction (`dir` is 1 for a forward primer, −1 for a reverse one). Returns null if it covers none. */
export function junctionOverlap(primer, dir, junctions){
  for (const j of junctions){
    if (j < primer.start || j >= primer.end) continue;
    const before = j - primer.start + 1, after = primer.end - j;
    return dir === 1
      ? {junction: j, five: before, three: after}
      : {junction: j, five: after, three: before};
  }
  return null;
}

/* ---------- Reference sequences ----------
   The reference is kept as one byte per base (0–3, 4 for anything else) plus the start and length of
   each sequence, so that a search is a single pass over a typed array. */
const CODE = (() => {
  const table = new Uint8Array(128).fill(4);
  'ACGT'.split('').forEach((c, i) => { table[c.charCodeAt(0)] = i; table[c.toLowerCase().charCodeAt(0)] = i; });
  return table;
})();
export const BASES = 'ACGTN';

/* Reads FASTA a piece at a time, so a large file can be read while it is still being downloaded.
   push(text) may be called with any pieces of the file; finish() returns {seq, entries}. */
export function referenceBuilder({name = ''} = {}){
  let seq = new Uint8Array(1 << 20);
  let at = 0, header = null, current = null, rest = '';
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
    current = {
      id: line.split(/\s+/)[0] || '',
      gene: (line.match(/gene:(\S+)/) || [])[1] || '',
      name: line,
      start: at, length: 0,
    };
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
        if (nl < 0){
          // keep the unfinished line for the next piece
          rest = data.slice(from);
          if (header !== null){ header += rest; rest = ''; }
          return;
        }
        let line = data.slice(from, nl);
        if (line.endsWith('\r')) line = line.slice(0, -1);
        from = nl + 1;
        if (header !== null){ startEntry(header + line); header = null; continue; }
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
  };
}

// FASTA text (one or more sequences) to {seq, entries}. Ensembl headers carry "gene:AT1G01010".
export function encodeReference(text, options = {}){
  const builder = referenceBuilder(options);
  builder.push(text);
  return builder.finish();
}

/* A reference in a form that is small enough to keep in the browser (IndexedDB refuses very large
   values): the bases as their own array, and the names and positions as a few compact pieces.
   Only the first word of each header (the id) and its "gene:" field are kept. */
export function packReference(reference){
  const {seq, entries, name} = reference;
  const starts = new Int32Array(entries.length), lengths = new Int32Array(entries.length);
  entries.forEach((e, i) => { starts[i] = e.start; lengths[i] = e.length; });
  return {
    version: 1,
    name,
    // slice, not subarray: the array keeps a buffer that is larger than the sequence
    seq: seq.slice(),
    ids: entries.map(e => e.id).join('\n'),
    genes: entries.map(e => e.gene).join('\n'),
    starts, lengths,
  };
}

export function unpackReference(packed){
  if (!packed || packed.version !== 1 || !packed.seq) return null;
  const ids = packed.ids.split('\n'), genes = packed.genes.split('\n');
  const entries = ids.map((id, i) => ({
    id, gene: genes[i] || '', name: id,
    start: packed.starts[i], length: packed.lengths[i],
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

const encode = s => Uint8Array.from(s, c => (c.charCodeAt(0) < 128 ? CODE[c.charCodeAt(0)] : 4));

/* The places a primer can anneal, on either strand of the reference.
   For every primer two queries are searched on the plus strand: the primer itself (it then anneals to the
   minus strand and extends towards higher positions, dir 1) and its reverse complement (it anneals to the
   plus strand and extends towards lower positions, dir −1).
   Returns [{primer, dir, entry, start, end, mismatches, endMismatches}], where start..end is the place on
   the plus strand, and the primer's 3' end is at `end` when dir is 1 and at `start` when dir is −1. */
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
  const mismatchAt = [];
  for (let i = 0; i < q.length; i++){
    const a = q.text[i], b = seq[start + i];
    if (a === b && a < 4) continue;
    mismatches++;
    mismatchAt.push(i);
    // distance from the 3' end of the primer
    const fromEnd = q.dir === 1 ? q.length - 1 - i : i;
    if (fromEnd < o.endWindow) endMismatches++;
    if (mismatches >= o.ignoreMismatch) return null;
  }
  return {primer: q.index, dir: q.dir, entry: index, start, end, mismatches, endMismatches, mismatchAt};
}

/* Products a set of primers would make in the reference: a site reading towards higher positions and one
   reading back, in the same sequence, the right distance apart.
   Returns [{entry, left, right, start, end, size}] sorted by size. */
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
  // `maxProducts` is a limit per primer pair, not on the whole search, so that looking at many pairs at
  // once gives each of them the same answer as looking at it on its own.
  const counts = [], truncatedPairs = [];
  for (const s of sites){
    if (s.dir !== -1) continue;
    const pair = s.primer >> 1;
    for (const f of forward.get(s.entry) || []){
      if ((f.primer >> 1) !== pair) continue; // the two primers of one pair only
      if (f.start > s.end) continue;
      const size = s.end - f.start + 1;
      if (size < o.minProduct || size > o.maxProduct) continue;
      if (f.end > s.end) continue;
      if ((counts[pair] || 0) >= o.maxProducts){ truncatedPairs[pair] = true; continue; }
      counts[pair] = (counts[pair] || 0) + 1;
      products.push({entry: s.entry, left: f, right: s, start: f.start, end: s.end, size});
    }
  }
  products.sort((a, b) => a.size - b.size);
  return {products, sites, truncated: truncatedPairs.some(Boolean), truncatedPairs, settings: o};
}

/* The specificity of every pair: the products each one makes in the reference, and which of them are a
   risk. `category(entry)` says whether a reference sequence is the target transcript ('target'), another
   transcript of the same gene ('variant') or something else ('other').
   All pairs are searched in a single pass over the reference. */
export function specificityOfAll(reference, pairs, options = {}, category = () => 'other'){
  const primers = [];
  for (const pair of pairs) primers.push(pair.left.sequence, pair.right.sequence);
  const {products, truncatedPairs, settings} = findProducts(reference, primers, options);
  return pairs.map((_pair, i) => {
    const mine = products.filter(p => (p.left.primer >> 1) === i);
    return describe(reference, mine, Boolean(truncatedPairs[i]), settings, category);
  });
}

/* The same for one pair on its own. */
export function specificity(reference, pair, options = {}, category = () => 'other'){
  const {products, truncated, settings} = findProducts(reference, [pair.left.sequence, pair.right.sequence], options);
  return describe(reference, products, truncated, settings, category);
}

function describe(reference, products, truncated, settings, category){
  // enough mismatches that the primer is taken not to prime there
  const safe = site => site.mismatches >= settings.minMismatch && site.endMismatches >= settings.minEndMismatch;
  const described = products.map(p => {
    const entry = reference.entries[p.entry];
    const side = site => ({
      mismatches: site.mismatches, endMismatches: site.endMismatches, primer: site.primer,
      start: site.start - entry.start, mismatchAt: site.mismatchAt, safe: safe(site),
    });
    const left = side(p.left), right = side(p.right);
    const where = category(entry); // 'target', 'variant' or 'other'
    const wanted = where === 'target' || (where === 'variant' && settings.spliceVariants);
    return {
      id: entry.id, gene: entry.gene, name: entry.name,
      size: p.size, start: p.start - entry.start, end: p.end - entry.start,
      left, right,
      category: where,
      onTarget: wanted,
      // Primer-BLAST rejects a pair when neither primer has mismatches enough to stop it priming.
      risk: !wanted && !left.safe && !right.safe,
      mismatches: left.mismatches + right.mismatches,
    };
  });
  described.sort((a, b) => Number(b.onTarget) - Number(a.onTarget) || Number(b.risk) - Number(a.risk)
    || a.mismatches - b.mismatches || a.size - b.size);
  const off = described.filter(p => !p.onTarget);
  const risky = described.filter(p => p.risk);
  return {
    products: described,
    onTarget: described.filter(p => p.onTarget),
    offTarget: off,
    risky,
    specific: risky.length === 0,
    worst: off.length ? Math.min(...off.map(p => p.mismatches)) : null,
    truncated,
    settings,
  };
}
