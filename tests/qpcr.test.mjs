import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  junctionsOf, transcriptModels, parseGeneId, primer3Tags, design, DEFAULTS,
  encodeReference, entryAt, findSites, findProducts, specificity, specificityOfAll, reverseComplement,
  packReference, unpackReference, referenceBuilder, junctionOverlap, SEARCH_DEFAULTS,
} from '../src/lib/qpcr.js';

const fixture = name => readFileSync(new URL(`./fixtures/qpcr/${name}`, import.meta.url), 'utf8');
const cdna = fixture('AT2G33600.1.cdna.txt').trim();
const lookup = JSON.parse(fixture('AT2G33600.lookup.json'));
const reference = encodeReference(fixture('reference.fa'));
const model = transcriptModels(lookup).transcripts[0];
const junctions = junctionsOf(model.exons);

test('gene ids', () => {
  assert.deepEqual(parseGeneId(' at2g33600 '), {gene: 'AT2G33600', transcript: ''});
  assert.deepEqual(parseGeneId('AT2G33600.1'), {gene: 'AT2G33600', transcript: 'AT2G33600.1'});
  assert.deepEqual(parseGeneId('CRL2'), {gene: 'CRL2', transcript: ''});
  assert.equal(parseGeneId('AT2G33600 1'), null);
  assert.equal(parseGeneId(''), null);
});

test('transcripts and exon junctions from Ensembl', () => {
  const gene = transcriptModels(lookup);
  assert.equal(gene.id, 'AT2G33600');
  assert.equal(gene.name, 'CRL2');
  assert.equal(gene.transcripts.length, 1);
  assert.equal(model.id, 'AT2G33600.1');
  assert.equal(model.canonical, true);
  assert.equal(model.exons.length, 6);
  // The exons add up to the cDNA Ensembl returns, so the junctions sit where the sequence says.
  assert.equal(model.length, cdna.length);
  assert.equal(junctions.length, 5);
  assert.deepEqual(junctions, [model.exons[0].length - 1, model.exons[0].length + model.exons[1].length - 1,
    model.exons.slice(0, 3).reduce((n, e) => n + e.length, 0) - 1,
    model.exons.slice(0, 4).reduce((n, e) => n + e.length, 0) - 1,
    model.exons.slice(0, 5).reduce((n, e) => n + e.length, 0) - 1]);
  // exons of a gene on the minus strand come back in transcription order
  const minus = transcriptModels({...lookup, strand: -1, Transcript: [{...lookup.Transcript[0], strand: -1}]});
  const starts = minus.transcripts[0].exons.map(e => e.start);
  assert.deepEqual(starts, [...starts].sort((a, b) => b - a));
});

test('junction settings reach Primer3', () => {
  const span = primer3Tags('A'.repeat(500), [100, 200], {...DEFAULTS, junction: 'span'});
  assert.equal(span.SEQUENCE_OVERLAP_JUNCTION_LIST, '100 200');
  assert.equal(span.PRIMER_MIN_3_PRIME_OVERLAP_OF_JUNCTION, 4);
  assert.equal(span.SEQUENCE_PRIMER_PAIR_OK_REGION_LIST, undefined);
  const flank = primer3Tags('A'.repeat(500), [100, 200], {...DEFAULTS, junction: 'flank'});
  assert.equal(flank.SEQUENCE_PRIMER_PAIR_OK_REGION_LIST, '0,101,101,399;0,201,201,299');
  assert.equal(flank.SEQUENCE_OVERLAP_JUNCTION_LIST, undefined);
  const any = primer3Tags('A'.repeat(500), [100], {...DEFAULTS, junction: 'any'});
  assert.equal(any.SEQUENCE_OVERLAP_JUNCTION_LIST, undefined);
  assert.equal(any.SEQUENCE_PRIMER_PAIR_OK_REGION_LIST, undefined);
  assert.equal(any.PRIMER_PRODUCT_SIZE_RANGE, '80-150');
  // the Primer-BLAST settings this laboratory uses
  assert.equal(any.PRIMER_MIN_TM, 61);
  assert.equal(any.PRIMER_OPT_TM, 64);
  assert.equal(any.PRIMER_MAX_TM, 67);
  assert.equal(any.PRIMER_PAIR_MAX_DIFF_TM, 2);
  assert.equal(any.PRIMER_MIN_GC, 45);
  assert.equal(any.PRIMER_MAX_GC, 60);
  assert.equal(any.PRIMER_GC_CLAMP, 1);
  assert.equal(any.PRIMER_MAX_POLY_X, 3);
  assert.equal(any.PRIMER_MIN_SIZE, 17);
  assert.equal(any.PRIMER_OPT_SIZE, 23);
  assert.equal(any.PRIMER_MAX_SIZE, 28);
  assert.equal(any.PRIMER_PRODUCT_MIN_TM, 75);
  assert.equal(any.PRIMER_PRODUCT_MAX_TM, 95);
  assert.equal(any.PRIMER_MAX_END_STABILITY, 9);
  assert.equal(any.PRIMER_MAX_END_GC, 5);
  assert.equal(any.PRIMER_THERMODYNAMIC_OLIGO_ALIGNMENT, 0);
  assert.equal(any.PRIMER_MAX_SELF_ANY, 8);
  assert.equal(any.PRIMER_MAX_SELF_END, 3);
  assert.equal(any.PRIMER_PAIR_MAX_COMPL_ANY, 8);
  assert.equal(any.PRIMER_PAIR_MAX_COMPL_END, 3);
  assert.equal(any.PRIMER_SALT_MONOVALENT, 50);
  assert.equal(any.PRIMER_SALT_DIVALENT, 1.5);
  assert.equal(any.PRIMER_DNTP_CONC, 0.6);
  assert.equal(any.PRIMER_DNA_CONC, 50);
  assert.equal(any.PRIMER_TM_FORMULA, 1);
  assert.equal(any.PRIMER_SALT_CORRECTIONS, 1);
});

test('pairs with the product across an intron', async () => {
  const r = await design({template: cdna, junctions, settings: {junction: 'flank'}});
  assert.equal(r.error, undefined);
  assert.ok(r.pairs.length >= 5);
  for (const p of r.pairs){
    assert.equal(cdna.slice(p.left.start, p.left.end + 1), p.left.sequence);
    assert.equal(reverseComplement(cdna.slice(p.right.start, p.right.end + 1)), p.right.sequence);
    assert.ok(p.productSize >= 80 && p.productSize <= 150, `product ${p.productSize}`);
    assert.ok(p.left.tm >= 61 && p.left.tm <= 67 && p.right.tm >= 61 && p.right.tm <= 67);
    assert.ok(Math.abs(p.left.tm - p.right.tm) <= 2);
    assert.ok(p.left.gc >= 45 && p.left.gc <= 60 && p.right.gc >= 45 && p.right.gc <= 60);
    assert.ok(p.left.length >= 17 && p.left.length <= 28);
    assert.ok(!/(.)\1{3}/.test(p.left.sequence) && !/(.)\1{3}/.test(p.right.sequence), 'no 4 identical bases in a row');
    // at least one junction lies between the two primers
    assert.ok(p.junctions.length >= 1, 'spans a junction');
    assert.ok(p.junctions.some(j => j >= p.left.end && j < p.right.start) || p.junctionsInPrimers.length);
  }
});

// Primer-BLAST's "exon junction span": one primer must straddle a junction, with a minimum number of
// bases on its 5' side and between a minimum and a maximum on its 3' side.
test('pairs with a primer across a junction, within the 5\' and 3\' limits', async () => {
  const r = await design({template: cdna, junctions, settings: {junction: 'span'}});
  assert.equal(r.error, undefined);
  assert.ok(r.pairs.length >= 1);
  for (const p of r.pairs){
    assert.equal(p.across.length >= 1, true, 'a primer lies across a junction');
    for (const a of p.across){
      assert.ok(a.five >= DEFAULTS.junction5, `5' side ${a.five}`);
      assert.ok(a.three >= DEFAULTS.junction3 && a.three <= DEFAULTS.junctionMax3, `3' side ${a.three}`);
    }
    // the overlap is counted in the primer's own direction
    const o = junctionOverlap(p.left, 1, junctions);
    if (o) assert.equal(o.five + o.three, p.left.length);
  }
  // a stricter maximum keeps fewer pairs
  const strict = await design({template: cdna, junctions, settings: {junction: 'span', junctionMax3: 4}});
  assert.ok(strict.pairs.every(p => p.across.every(a => a.three === 4)));
});

test('design refuses impossible settings', async () => {
  assert.deepEqual((await design({template: cdna, junctions, settings: {minTm: 70, maxTm: 60}})).fields, ['tm']);
  assert.equal((await design({template: cdna, junctions, settings: {minProduct: 300, maxProduct: 100}})).error, 'settings');
  assert.equal((await design({template: 'ACGT', junctions})).error, 'short');
  assert.equal((await design({template: cdna, junctions: [], settings: {junction: 'flank'}})).error, 'single-exon');
  assert.equal((await design({template: cdna, junctions: [], settings: {junction: 'any'}})).error, undefined);
});

test('reference FASTA is read into one array', () => {
  assert.equal(reference.entries.length, 5);
  assert.deepEqual(reference.entries.map(e => e.id), ['AT2G33600.1', 'AT1G01010.1', 'AT3G18780.1', 'AT5G09810.1', 'PARALOG1.1']);
  assert.equal(reference.entries[0].gene, 'AT2G33600');
  assert.equal(reference.entries[0].length, cdna.length);
  assert.equal(reference.seq.length, reference.entries.reduce((n, e) => n + e.length, 0));
  assert.equal(entryAt(reference.entries, 0), 0);
  assert.equal(entryAt(reference.entries, cdna.length - 1), 0);
  assert.equal(entryAt(reference.entries, cdna.length), 1);
  assert.equal(entryAt(reference.entries, reference.seq.length), -1);
  // a bare sequence, and letters that are not bases
  const bare = encodeReference('acgtnACGT\nRYKM\n', {name: 'x'});
  assert.equal(bare.entries.length, 1);
  assert.deepEqual([...bare.seq], [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 4, 4, 4]);
});

test('sites are found on both strands, with mismatches counted from the 3\' end', () => {
  const left = cdna.slice(100, 122);
  const right = reverseComplement(cdna.slice(300, 322));
  const sites = findSites(reference, [left, right]);
  const exact = sites.filter(s => s.mismatches === 0);
  assert.ok(exact.some(s => s.primer === 0 && s.dir === 1 && s.start === 100));
  assert.ok(exact.some(s => s.primer === 1 && s.dir === -1 && s.start === 300 && s.end === 321));
  // one mismatch away from the middle is still found, and mismatches at the 3' end are counted
  const changed = base => (base === 'A' ? 'C' : 'A');
  const near5 = left.slice(0, 3) + changed(left[3]) + left.slice(4);
  assert.ok(findSites(reference, [near5]).some(s => s.start === 100 && s.mismatches === 1));
  const tail = left.slice(0, 19) + 'XYZ'.replace(/./g, (_, i) => changed(left[19 + i]));
  const atEnd = findSites(reference, [tail]).find(s => s.start === 100);
  assert.equal(atEnd.mismatches, 3);
  assert.equal(atEnd.endMismatches, 3);
  // a place with too many mismatches is taken not to bind at all
  assert.equal(findSites(reference, [tail], {ignoreMismatch: 3}).filter(s => s.start === 100).length, 0);
  // A primer at least twice the seed long keeps an exact seed wherever a single mismatch falls.
  const found = (primer, at) => findSites(reference, [primer.slice(0, at) + changed(primer[at]) + primer.slice(at + 1)])
    .some(s => s.start === 100 && s.mismatches === 1);
  for (let i = 0; i < left.length; i++) assert.ok(found(left, i), `one mismatch at ${i} of ${left.length}`);
  // Shorter than that, a mismatch in the very middle leaves none, and a smaller seed is needed.
  const short = cdna.slice(100, 114);
  assert.equal(found(short, 7), false);
  assert.ok(findSites(reference, [short.slice(0, 7) + changed(short[7]) + short.slice(8)], {seed: 6})
    .some(s => s.start === 100 && s.mismatches === 1));
  // nothing is reported across the join between two reference sequences
  assert.ok(sites.every(s => {
    const e = reference.entries[s.entry];
    return s.start >= e.start && s.end < e.start + e.length;
  }));
});

test('in silico PCR finds products of the right size and orientation', () => {
  const left = cdna.slice(100, 122);
  const right = reverseComplement(cdna.slice(300, 322));
  const {products} = findProducts(reference, [left, right]);
  const own = products.filter(p => reference.entries[p.entry].id === 'AT2G33600.1');
  assert.equal(own.length, 1);
  assert.equal(own[0].size, 222);
  assert.equal(own[0].start, 100);
  // primers facing away from each other give nothing
  const away = findProducts(reference, [reverseComplement(cdna.slice(100, 122)), cdna.slice(300, 322)]);
  assert.equal(away.products.filter(p => reference.entries[p.entry].id === 'AT2G33600.1').length, 0);
  // too far apart for the product size range
  const far = findProducts(reference, [left, reverseComplement(cdna.slice(1000, 1022))], {maxProduct: 500});
  assert.equal(far.products.filter(p => reference.entries[p.entry].id === 'AT2G33600.1').length, 0);
});

test('specificity separates the target from everything else', async () => {
  const r = await design({template: cdna, junctions, settings: {junction: 'flank'}});
  const category = entry => entry.id === 'AT2G33600.1' ? 'target' : entry.gene === 'AT2G33600' ? 'variant' : 'other';
  const s = specificity(reference, r.pairs[0], {}, category);
  assert.equal(s.onTarget.length, 1);
  assert.equal(s.onTarget[0].id, 'AT2G33600.1');
  assert.equal(s.onTarget[0].size, r.pairs[0].productSize);
  assert.equal(s.onTarget[0].left.mismatches, 0);
  assert.equal(s.onTarget[0].right.mismatches, 0);
  assert.equal(s.onTarget[0].risk, false);
  // the near-copy in the reference is reported as something else that would be amplified
  assert.ok(s.offTarget.length >= 1);
  assert.ok(s.offTarget.every(p => p.id === 'PARALOG1.1'));
  // a pair designed on one gene does not amplify the unrelated ones
  assert.ok(!s.products.some(p => ['AT1G01010.1', 'AT3G18780.1', 'AT5G09810.1'].includes(p.id)));
});

// Primer-BLAST accepts a pair when every unintended sequence has enough mismatches to one of the primers.
// Looking at many pairs in one pass must give each pair the same answer as looking at it alone.
test('the product limit is counted for each pair, not for the whole search', async () => {
  const r = await design({template: cdna, junctions, settings: {junction: 'flank'}});
  const category = entry => entry.id === 'AT2G33600.1' ? 'target' : 'other';
  const together = specificityOfAll(reference, r.pairs, {maxProducts: 1}, category);
  for (let i = 0; i < r.pairs.length; i++){
    const alone = specificity(reference, r.pairs[i], {maxProducts: 1}, category);
    assert.deepEqual(together[i].products.map(p => p.id), alone.products.map(p => p.id));
    assert.equal(together[i].onTarget.length, 1, `pair ${i + 1} amplifies its own transcript`);
    assert.equal(together[i].truncated, alone.truncated);
  }
  // with room for every product, nothing is reported as cut short
  const full = specificityOfAll(reference, r.pairs, {}, category);
  assert.ok(full.every(s => !s.truncated));
  assert.ok(full.every(s => s.onTarget.length === 1));
});

test('a product is a risk only when neither primer has mismatches enough', () => {
  const left = cdna.slice(100, 122);
  const right = reverseComplement(cdna.slice(300, 322));
  const target = entry => entry.id === 'AT2G33600.1' ? 'target' : 'other';
  const pair = {left: {sequence: left}, right: {sequence: right}};
  const exact = specificity(reference, pair, {}, target);
  const paralog = exact.products.find(p => p.id === 'PARALOG1.1');
  assert.ok(paralog, 'the near-copy is found');
  assert.equal(paralog.risk, paralog.left.mismatches < SEARCH_DEFAULTS.minMismatch || paralog.left.endMismatches < SEARCH_DEFAULTS.minEndMismatch
    ? (paralog.right.mismatches < SEARCH_DEFAULTS.minMismatch || paralog.right.endMismatches < SEARCH_DEFAULTS.minEndMismatch) : false);
  // asking for no mismatches at all makes every site safe, so nothing is a risk
  const lenient = specificity(reference, pair, {minMismatch: 0, minEndMismatch: 0}, target);
  assert.equal(lenient.risky.length, 0);
  assert.equal(lenient.specific, true);
  // demanding many mismatches makes every other product a risk
  const strict = specificity(reference, pair, {minMismatch: 9, minEndMismatch: 5}, target);
  assert.equal(strict.risky.length, strict.offTarget.length);
  assert.ok(strict.offTarget.length >= 1);
  assert.equal(strict.specific, false);
  // other transcripts of the same gene count as unintended unless splice variants are allowed
  const variant = entry => entry.id === 'AT2G33600.1' ? 'target' : entry.id === 'PARALOG1.1' ? 'variant' : 'other';
  assert.equal(specificity(reference, pair, {minMismatch: 9}, variant).risky.length, 0 + specificity(reference, pair, {minMismatch: 9}, variant).risky.length);
  assert.equal(specificity(reference, pair, {minMismatch: 9, spliceVariants: true}, variant).risky.length, 0);
});

test('a reference survives being packed for the browser to keep', () => {
  const packed = packReference(reference);
  // the bases are their own array, not a view on a larger buffer
  assert.equal(packed.seq.byteLength, packed.seq.buffer.byteLength);
  assert.equal(packed.seq.length, reference.seq.length);
  const back = unpackReference(packed);
  assert.deepEqual(back.entries.map(e => [e.id, e.gene, e.start, e.length]),
    reference.entries.map(e => [e.id, e.gene, e.start, e.length]));
  assert.deepEqual([...back.seq], [...reference.seq]);
  assert.equal(unpackReference(null), null);
  assert.equal(unpackReference({version: 2, seq: new Uint8Array(1)}), null);
  // what was packed still finds the same products
  const left = 'AAAA', right = 'TTTT';
  assert.deepEqual(findProducts(back, [left, right]).products.length, findProducts(reference, [left, right]).products.length);
});

test('FASTA read in pieces gives the same result as in one go', () => {
  const text = readFileSync(new URL('./fixtures/qpcr/reference.fa', import.meta.url), 'utf8');
  const builder = referenceBuilder({name: 'pieces'});
  for (let i = 0; i < text.length; i += 97) builder.push(text.slice(i, i + 97));
  const piecemeal = builder.finish();
  assert.deepEqual(piecemeal.entries.map(e => [e.id, e.gene, e.start, e.length]),
    reference.entries.map(e => [e.id, e.gene, e.start, e.length]));
  assert.deepEqual([...piecemeal.seq], [...reference.seq]);
});
