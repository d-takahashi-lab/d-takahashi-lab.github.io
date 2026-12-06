import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  encodeReference, referenceBuilder, findSites, findProducts, entryAt, alignment, SEARCH_DEFAULTS,
} from '../src/lib/cellfree-reference.js';
import {crossAmplification, designSpecificPrimers, NOT_EVALUATED, specificityRows} from '../src/lib/cellfree-specificity.js';
import {designTarget} from '../src/lib/cellfree-specificity.js';
import {selectRegion, candidates} from '../src/lib/cellfree.js';
import {parseFasta, reverseComplement} from '../src/lib/sequence.js';

const file = name => readFileSync(new URL(`./fixtures/cellfree/${name}`, import.meta.url), 'utf8');
const cds = parseFasta(file('AT5G06760.1.cds.fa'))[0].sequence;
const hard = encodeReference(file('reference.fa'), {name: 'test reference'});
const fixable = encodeReference(file('reference-fixable.fa'), {name: 'fixable reference'});
const isTarget = entry => entry.id === 'AT5G06760.1';
const region = selectRegion(cds);
const pairOf = (f, r) => ({
  forward: candidates(region, 1, {minLength: f, maxLength: f})[0],
  reverse: candidates(region, -1, {minLength: r, maxLength: r})[0],
});

test('a FASTA is read into one array of bases, with one entry per sequence', () => {
  assert.equal(hard.entries.length, 5);
  assert.deepEqual(hard.entries.map(e => e.id),
    ['AT5G06760.1', 'PARALOG1.1', 'COPY1.1', 'FLIPPED1.1', 'UNRELATED1.1']);
  assert.equal(hard.entries[0].length, cds.length);
  assert.equal(hard.seq.length, hard.entries.reduce((n, e) => n + e.length, 0));
  assert.equal(entryAt(hard.entries, 0), 0);
  assert.equal(entryAt(hard.entries, cds.length), 1);
  assert.equal(entryAt(hard.entries, hard.seq.length), -1);
  assert.match(hard.entries[1].description, /two mismatches/);
});

test('a FASTA read in pieces gives the same result as in one go', () => {
  const text = file('reference.fa');
  const builder = referenceBuilder({name: 'test reference'});
  for (let i = 0; i < text.length; i += 37) builder.push(text.slice(i, i + 37));
  const piecewise = builder.finish();
  assert.deepEqual([...piecewise.seq], [...hard.seq]);
  assert.deepEqual(piecewise.entries.map(e => e.id), hard.entries.map(e => e.id));
});

test('sites are found on both strands, with the mismatches counted from the 3′ end', () => {
  const primer = cds.slice(0, 22);
  const sites = findSites(hard, [primer]);
  // the target itself, with no mismatches
  const onTarget = sites.find(s => s.entry === 0 && s.dir === 1);
  assert.equal(onTarget.start, 0);
  assert.equal(onTarget.mismatches, 0);
  // the flipped sequence carries the same site on the other strand
  const flipped = sites.find(s => hard.entries[s.entry].id === 'FLIPPED1.1');
  assert.equal(flipped.dir, -1);
  // a mismatch within the last 5 bases is counted separately
  const changed = primer.slice(0, 20) + (primer[20] === 'A' ? 'C' : 'A') + primer[21];
  const near3 = findSites(hard, [changed]).find(s => s.entry === 0);
  assert.equal(near3.mismatches, 1);
  assert.equal(near3.endMismatches, 1);
  assert.deepEqual(near3.mismatchAt, [20]);
  // too many mismatches, or one too close to the 3' end, and the site is taken not to prime
  assert.equal(findSites(hard, [changed], {maxEndMismatches: 0}).filter(s => s.entry === 0).length, 0);
  const many = 'ACGTACGTACGTACGTACGTAC';
  assert.equal(findSites(hard, [many], {maxMismatches: 0}).length, 0);
});

test('a product needs the two primers facing each other, the right distance apart', () => {
  const pair = pairOf(26, 20);
  const {products} = findProducts(hard, [pair.forward.annealing, pair.reverse.annealing]);
  const ids = products.map(p => hard.entries[p.entry].id);
  assert.ok(ids.includes('AT5G06760.1'));
  // both sites are in FLIPPED1.1, but pointing the wrong way, so no product forms
  assert.ok(!ids.includes('FLIPPED1.1'));
  assert.ok(!ids.includes('UNRELATED1.1'));
  const own = products.find(p => hard.entries[p.entry].id === 'AT5G06760.1');
  assert.equal(own.size, cds.length - 3, 'the whole coding region without the stop codon');
  // a product outside the size limits is not reported
  assert.equal(findProducts(hard, [pair.forward.annealing, pair.reverse.annealing],
    {maxProduct: 100}).products.length, 0);
});

test('cross-amplification separates the target from everything else', () => {
  const r = crossAmplification(hard, pairOf(26, 20), {}, isTarget);
  assert.ok(r.evaluated);
  assert.equal(r.onTarget.length, 1);
  assert.equal(r.onTarget[0].id, 'AT5G06760.1');
  assert.equal(r.specific, false);
  assert.deepEqual(r.offTarget.map(p => p.id).sort(), ['COPY1.1', 'PARALOG1.1']);
  // the exact copy is the worse of the two, and comes first
  assert.equal(r.worst.id, 'COPY1.1');
  assert.equal(r.worst.mismatches, 0);
  const paralog = r.offTarget.find(p => p.id === 'PARALOG1.1');
  assert.ok(paralog.mismatches > 0);
  assert.equal(r.sequences, 5);
  // positions are given inside each sequence, 1-based, with the strand
  assert.equal(r.onTarget[0].forward.from, 1);
  assert.equal(r.onTarget[0].reverse.to, cds.length - 3);
  assert.equal(r.onTarget[0].reverse.strand, '-');
});

test('the alignment lines up the primer with the place it binds', () => {
  const pair = pairOf(26, 20);
  const site = findSites(hard, [pair.forward.annealing]).find(s => hard.entries[s.entry].id === 'PARALOG1.1');
  const a = alignment(hard, site, pair.forward.annealing);
  assert.equal(a.primer.length, a.marks.length);
  assert.equal(a.primer.length, a.reference.length);
  assert.equal(a.marks.split('|').length - 1, a.primer.length - site.mismatches);
  for (const at of a.mismatchAt) assert.equal(a.marks[at], ' ');
  // the reverse primer is shown in its own direction, not the plus strand's
  const rsite = findSites(hard, [pair.reverse.annealing]).find(s => s.entry === 0 && s.dir === -1);
  const ra = alignment(hard, rsite, pair.reverse.annealing);
  assert.equal(ra.reference, pair.reverse.annealing);
  assert.equal(ra.marks, '|'.repeat(pair.reverse.annealing.length));
});

test('without a reference, specificity is reported as not evaluated', () => {
  const r = designTarget(cds, {});
  assert.equal(r.specificity.evaluated, false);
  assert.equal(r.specificity.specific, null);
  assert.match(r.specificity.note, /not evaluated/);
  assert.equal(r.grade, 'PASS', 'the design itself still passes');
  assert.deepEqual(specificityRows('x', NOT_EVALUATED), []);
});

// The ends of the region are fixed, but how far each primer reaches inwards is not: a different
// length can be enough to escape a near-identical sequence.
test('another length is tried when a pair would amplify something else', () => {
  // 20 and 20 would amplify the near-identical sequence
  const naive = crossAmplification(fixable, pairOf(20, 20), {}, isTarget);
  assert.deepEqual(naive.offTarget.map(p => p.id), ['NEAR1.1']);
  // the designer finds a pair that does not
  const r = designSpecificPrimers(region, fixable, {isTarget});
  assert.equal(r.grade, 'PASS');
  assert.ok(r.specificity.specific);
  assert.equal(r.specificity.offTarget.length, 0);
  assert.equal(r.advice, undefined);
  // and the ends of the region are still where they were
  assert.ok(region.coding.startsWith(r.forward.annealing));
  assert.ok(region.coding.endsWith(reverseComplement(r.reverse.annealing)));
});

test('when no length escapes, the best pair is returned with what to do instead', () => {
  const r = designSpecificPrimers(region, hard, {isTarget});
  assert.equal(r.grade, 'WARNING');
  assert.ok(r.orderable, 'it is shown, but marked');
  assert.ok(r.reasons.includes('cross-amplification'));
  assert.match(r.advice, /pre-PCR/);
  assert.match(r.advice, /synthetic DNA/);
  assert.ok(r.triedPairs > 1, 'more than one length was tried');
  assert.ok(r.specificity.offTarget.length >= 1);
});

test('one call gives the primers, the products and a row per product', () => {
  const r = designTarget(cds, {reference: hard, targetId: 'AT5G06760.1'});
  assert.equal(r.grade, 'WARNING');
  assert.ok(r.template.check.ok);
  assert.match(r.advice, /pre-PCR/);
  const rows = r.rows;
  assert.equal(rows.length, r.specificity.products.length);
  const own = rows.find(x => x.reference === 'AT5G06760.1');
  assert.equal(own.kind, 'on-target');
  assert.equal(own.risk, '');
  const copy = rows.find(x => x.reference === 'COPY1.1');
  assert.equal(copy.kind, 'off-target');
  assert.equal(copy.risk, 'high', 'no mismatches at all');
  assert.equal(rows.find(x => x.reference === 'PARALOG1.1').risk, 'medium');
  assert.deepEqual(Object.keys(own), ['target', 'reference', 'forwardPosition', 'reversePosition',
    'forwardMismatches', 'reverseMismatches', 'endMismatches', 'size', 'kind', 'risk']);
});

test('primers given by hand are searched too, and never silently redesigned', () => {
  const manualF = 'CCACCCACCACCACCAATGCAGTCGATGAAAGAAACAGCTTCGA';
  const manualR = 'TTAGTGGTGGTGATGATGGTGTCCAGTATATCCCCCGCCGGTTC';
  const r = designTarget(cds, {forward: manualF, reverse: manualR, reference: hard, targetId: 'AT5G06760.1'});
  assert.ok(r.manual);
  assert.equal(r.forward.sequence, manualF, 'the primer is used exactly as given');
  assert.ok(r.specificity.evaluated);
  assert.equal(r.specificity.onTarget.length, 1);
  assert.ok(r.specificity.offTarget.length >= 1);
  assert.equal(r.grade, 'WARNING', 'sound primers, but they amplify something else as well');
  // the search uses the annealing part only: the common tails are not in the template at the 1st PCR
  assert.ok(r.specificity.onTarget[0].forward.to - r.specificity.onTarget[0].forward.from + 1
    === manualF.length - 16);
});

test('the search settings are reported with the result', () => {
  const r = crossAmplification(hard, pairOf(26, 20), {maxMismatches: 2}, isTarget);
  assert.equal(r.settings.maxMismatches, 2);
  assert.equal(r.settings.endWindow, SEARCH_DEFAULTS.endWindow);
  assert.equal(r.settings.maxEndMismatches, SEARCH_DEFAULTS.maxEndMismatches);
  assert.equal(r.referenceName, 'test reference');
  assert.equal(r.bases, hard.seq.length);
});
