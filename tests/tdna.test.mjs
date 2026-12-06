import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runBoulder, runPrimer3, boulder, parseBoulder} from '../src/lib/primer3.js';
import {reverseComplement, cleanSequence, parseFasta, locateFlank, design, designRegions, oligoTm, parseLocus, geneModels, BORDER_PRIMERS, DEFAULTS} from '../src/lib/tdna.js';

const fixture = name => new URL(`./fixtures/primer3/${name}`, import.meta.url);

// The WebAssembly build gives exactly the output of primer3_core 2.6.1 built natively (clang, macOS).
for (const name of ['example', 'primer_check', 'primer_task']){
  test(`Primer3 (WebAssembly) matches native primer3_core: ${name}`, async () => {
    const {text} = await runBoulder(readFileSync(fixture(`${name}.input`), 'utf8'));
    assert.equal(text, readFileSync(fixture(`${name}.native.output`), 'utf8'));
  });
}

test('Boulder-IO round trip and bad values', async () => {
  assert.equal(boulder({A: 1, B: 'x', C: ''}), 'A=1\nB=x\n=\n');
  assert.throws(() => boulder({A: 'x=y'}));
  assert.deepEqual(parseBoulder('A=1\nB=2=3\n=\nC=4\n'), {A: '1', B: '2=3'});
  const {tags} = await runPrimer3({PRIMER_TASK: 'check_primers', SEQUENCE_PRIMER: 'ATTTTGCCGATTTCGGAAC', PRIMER_PICK_ANYWAY: 1});
  assert.ok(Number(tags.PRIMER_LEFT_0_TM) > 50 && Number(tags.PRIMER_LEFT_0_TM) < 60);
});

// A reproducible random genome (mulberry32).
function genome(n, seed = 1){
  let a = seed;
  const next = () => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return (t ^ t >>> 14) >>> 0;
  };
  return Array.from({length: n}, () => 'ACGT'[next() >>> 30]).join('');
}
const G = genome(4000, 7);
// Vector left in the read. Its last base must differ from the genome next to the junction, or the match
// would rightly extend into it (microhomology at the junction).
const VECTOR = 'GGTGGCAGGATATATTGTG';
const vectorBefore = base => VECTOR + (base === 'A' ? 'C' : 'A');

test('sequences: reverse complement, cleaning and FASTA', () => {
  assert.equal(reverseComplement('AACGTN'), 'NACGTT');
  assert.deepEqual(cleanSequence('acg t\n12 RYu*-x'), {sequence: 'ACGTNNT', dropped: 1});
  // parseFasta also reports how much was thrown away; only the name and the sequence matter here
  const records = r => r.map(({name, sequence}) => ({name, sequence}));
  assert.deepEqual(records(parseFasta('>a desc\nACGT\nac\n>b\n\nGG\n')), [{name: 'a desc', sequence: 'ACGTAC'}, {name: 'b', sequence: 'GG'}]);
  assert.deepEqual(records(parseFasta('ACGT\nTT')), [{name: '', sequence: 'ACGTTT'}]);
  assert.deepEqual(parseFasta('>x\nACGRT')[0], {name: 'x', sequence: 'ACGNT', dropped: 0, ambiguous: 1});
});

test('FST on the plus strand: site is its first plant base, RP side to the right', () => {
  const r = locateFlank(G, vectorBefore(G[1999]) + G.slice(2000, 2250));
  assert.equal(r.site, 2000);
  assert.equal(r.direction, 1);
  assert.equal(r.vector, VECTOR.length + 1);
  assert.equal(r.identity, 1);
  assert.equal(r.ambiguous, false);
});

test('FST on the minus strand: RP side to the left', () => {
  const r = locateFlank(G, (vectorBefore(reverseComplement(G[2000])) + reverseComplement(G.slice(1750, 2000))).toLowerCase());
  assert.equal(r.site, 1999);
  assert.equal(r.direction, -1);
  assert.equal(r.vector, VECTOR.length + 1);
});

test('FST with sequencing errors and one absent from the template', () => {
  const read = G.slice(3000, 3300).split('');
  [40, 41, 120, 200].forEach(i => { read[i] = read[i] === 'A' ? 'C' : 'A'; });
  const r = locateFlank(G, read.join(''));
  assert.equal(r.site, 3000);
  assert.ok(r.identity > 0.98 && r.identity < 1);
  assert.equal(locateFlank(G, genome(300, 99)).error, 'fst-not-found');
  assert.equal(locateFlank(G, 'ACGT').error, 'fst-short');
});

test('regions: [LP zone][Ext5][MaxN] site [Ext3][RP zone], as in SIGnAL', () => {
  const s = DEFAULTS;
  // SIGnAL: 1301 bp with the site at 800, primers from 0–200 and 1100–1300
  assert.deepEqual(designRegions(1301, 800, 1, s), {oriented: 800, left: {start: 0, length: 201}, right: {start: 1100, length: 201}});
  // turned around: site 500 of 1301 becomes 800 in the reverse complement
  assert.equal(designRegions(1301, 500, -1, s).oriented, 800);
  assert.deepEqual(designRegions(4000, 700, 1, s), {error: 'short', needLeft: 100, needRight: 0});
  assert.deepEqual(designRegions(4000, 3600, 1, s), {error: 'short', needLeft: 0, needRight: 101});
});

const LBb13 = BORDER_PRIMERS.find(b => b.id === 'LBb1.3');

test('design, FST to the right: primers lie in their zones and bands add up', async () => {
  const r = await design({template: G, site: 2000, direction: 1, border: LBb13});
  assert.ok(!r.error, r.message);
  assert.ok(r.pairs.length > 0);
  // the optimum Tm follows the border primer
  assert.equal(r.settings.optTm, Math.round(await oligoTm(LBb13.sequence) * 10) / 10);
  for (const p of r.pairs){
    assert.equal(p.left.sequence, G.slice(p.left.start, p.left.end + 1));
    assert.equal(p.right.sequence, reverseComplement(G.slice(p.right.start, p.right.end + 1)));
    assert.ok(p.left.start >= 1200 && p.left.end <= 1400);
    assert.ok(p.right.start >= 2300 && p.right.end <= 2500);
    assert.equal(p.wildType, p.right.end - p.left.start + 1);
    assert.equal(p.rpToSite, p.right.end - 2000);
    assert.deepEqual(p.insertion, {min: 110 + p.rpToSite, max: 410 + p.rpToSite});
    assert.ok(Math.abs(p.border.tm - r.settings.optTm) < 0.06);
  }
  assert.deepEqual(r.regions, {left: {start: 1200, end: 1400}, right: {start: 2300, end: 2500}});
});

test('design, FST to the left: RP lies left of the site and LP right of it', async () => {
  const r = await design({template: G, site: 1999, direction: -1, border: LBb13, settings: {count: 3}});
  assert.ok(!r.error, r.message);
  assert.ok(r.pairs.length > 0 && r.pairs.length <= 3);
  for (const p of r.pairs){
    assert.equal(p.right.sequence, G.slice(p.right.start, p.right.end + 1));
    assert.equal(p.left.sequence, reverseComplement(G.slice(p.left.start, p.left.end + 1)));
    assert.ok(p.right.start >= 1999 - 500 && p.right.end <= 1999 - 300);
    assert.ok(p.left.start >= 1999 + 600 && p.left.end <= 1999 + 800);
    assert.equal(p.rpToSite, 1999 - p.right.start);
    assert.equal(p.wildType, p.left.end - p.right.start + 1);
  }
});

// SALK_000002 (chr2:14227984, FST towards lower positions). SIGnAL (2026-12-04, default settings) used the
// 1301 bp around it (reverse strand, site at 800), took primers from 0–200 and 1100–1300, and gave
// LP TGATGGAAAATATGTTGCACAAC (170, Tm 59.76), RP CGTTGAAGCAAAAGTTAAGCG (1251, Tm 60.06), BP+RP 561–861 bp.
// Which candidate Primer3 ranks first depends on settings SIGnAL does not show, so the primers themselves
// are compared by their Tm, their zones and the band sizes they give.
test('SALK_000002: Tm, primer zones and band sizes agree with SIGnAL', async () => {
  const [{name, sequence}] = parseFasta(readFileSync(new URL('./fixtures/tdna/SALK_000002.fa', import.meta.url), 'utf8'));
  assert.match(name, /^chr2:14226984-/);
  assert.equal((await oligoTm('TGATGGAAAATATGTTGCACAAC', 'signal')).toFixed(2), '59.76');
  assert.equal((await oligoTm('CGTTGAAGCAAAAGTTAAGCG', 'signal')).toFixed(2), '60.06');
  const site = 14227984 - 14226984;
  const r = await design({template: sequence, site, direction: -1, border: LBb13, settings: {calculation: 'signal', matchBorderTm: false}});
  assert.ok(!r.error, r.message);
  // SIGnAL's primers, located on the forward strand of the fixture
  const lp = sequence.indexOf(reverseComplement('TGATGGAAAATATGTTGCACAAC'));
  const rp = sequence.indexOf('CGTTGAAGCAAAAGTTAAGCG');
  assert.ok(lp >= r.regions.left.start && lp + 22 <= r.regions.left.end);
  assert.ok(rp >= r.regions.right.start && rp + 20 <= r.regions.right.end);
  // SIGnAL's coordinates on its reverse-strand 1301 bp: 0 there is 1000 + 800 here
  assert.equal(1800 - (lp + 22), 170);
  assert.equal(1800 - rp, 1251);
  assert.deepEqual(r.regions, {left: {start: 1600, end: 1800}, right: {start: 500, end: 700}});
  // BP+RP band for SIGnAL's RP: 110 + (1251 − 800) to that + MaxN
  const toSite = site - rp;
  assert.deepEqual({min: 110 + toSite, max: 410 + toSite}, {min: 561, max: 861});
  for (const p of r.pairs) assert.deepEqual(p.insertion, {min: 110 + p.rpToSite, max: 410 + p.rpToSite});
});

test('design reports errors', async () => {
  assert.equal((await design({template: G, site: 100, direction: 1})).error, 'short');
  assert.equal((await design({template: G, site: 2000, direction: 1, settings: {zone: 10}})).error, 'settings');
  assert.equal((await design({template: G, site: 5000, direction: 1})).error, 'site');
  assert.deepEqual((await design({template: G, site: 2000, direction: 1, settings: {minTm: 65, matchBorderTm: false}})).fields, ['tm']);
});

test('Arabidopsis loci', () => {
  assert.deepEqual(parseLocus(' at1g01010.1 '), {gene: 'AT1G01010'});
  assert.deepEqual(parseLocus('Chr1:12,345'), {chromosome: '1', position: 12345});
  assert.deepEqual(parseLocus('chr5 200'), {chromosome: '5', position: 200});
  assert.deepEqual(parseLocus('ChrC:10'), {chromosome: 'Pt', position: 10});
  assert.equal(parseLocus('AT6G01010'), null);
});

test('gene models from Ensembl overlap features', () => {
  const features = [
    {feature_type: 'gene', id: 'AT2G33600', external_name: 'CRL2', start: 100, end: 900, strand: 1, biotype: 'protein_coding'},
    {feature_type: 'transcript', id: 'AT2G33600.2', Parent: 'AT2G33600', start: 100, end: 900},
    {feature_type: 'transcript', id: 'AT2G33600.1', Parent: 'AT2G33600', is_canonical: 1, start: 100, end: 900},
    {feature_type: 'exon', Parent: 'AT2G33600.1', start: 500, end: 900},
    {feature_type: 'exon', Parent: 'AT2G33600.1', start: 100, end: 300},
    {feature_type: 'exon', Parent: 'AT2G33600.2', start: 100, end: 900},
    {feature_type: 'cds', Parent: 'AT2G33600.1', start: 150, end: 300},
    {feature_type: 'gene', id: 'AT2G33590', external_name: 'AT2G33590', start: 10, end: 50, strand: -1, biotype: 'protein_coding'},
  ];
  assert.deepEqual(geneModels(features), [
    {id: 'AT2G33590', name: '', strand: -1, start: 10, end: 50, biotype: 'protein_coding', transcript: '', exons: [], cds: []},
    {id: 'AT2G33600', name: 'CRL2', strand: 1, start: 100, end: 900, biotype: 'protein_coding', transcript: 'AT2G33600.1',
      exons: [{start: 100, end: 300}, {start: 500, end: 900}], cds: [{start: 150, end: 300}]},
  ]);
});
