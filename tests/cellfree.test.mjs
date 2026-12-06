import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  VERSION, WHEAT_GERM_SPLIT_PCR, DEFAULTS, PREFERRED, EXTENDED,
  inspectCds, selectRegion, firstPcrProduct, shortUtr, fivePrimeRegion,
  expressionTemplate, verifyTemplate, candidates, designPrimers, manualPrimers, design,
  complementarity,
} from '../src/lib/cellfree.js';
import {reverseComplement, translate, parseFasta} from '../src/lib/sequence.js';
import {tm} from '../src/lib/tm.js';

const system = WHEAT_GERM_SPLIT_PCR;
const read = name => parseFasta(readFileSync(new URL(`./fixtures/cellfree/${name}`, import.meta.url), 'utf8'))[0].sequence;
// AtLEA4-5 (AT5G06760.1), the test case of the manual: 477 bp with the stop codon, 158 aa.
const cds = read('AT5G06760.1.cds.fa');
const manualF = 'CCACCCACCACCACCAATGCAGTCGATGAAAGAAACAGCTTCGA';
const manualR = 'TTAGTGGTGGTGATGATGGTGTCCAGTATATCCCCCGCCGGTTC';

/* ---------- the sequences of the system ---------- */

test('the common sequences are what they claim to be', () => {
  assert.equal(system.forwardTail.length, 16);
  assert.equal(system.his6StopTail.length, 21);
  // the reverse complement of the tail is His6 followed by a stop codon
  const sense = reverseComplement(system.his6StopTail);
  assert.equal(sense, 'CACCATCATCACCACCACTAA');
  assert.equal(translate(sense), 'HHHHHH*');
  // condition A is that same 21 nt; condition B is 80 nt of 3'-UTR in front of it
  assert.equal(system.universalReverse.A.sequence, system.his6StopTail);
  assert.equal(system.universalReverse.B.sequence.length, 101);
  assert.ok(system.universalReverse.B.sequence.endsWith(system.his6StopTail));
  assert.equal(shortUtr(system).sequence.length, 80);
  assert.match(VERSION, /^\d+\.\d+$/);
});

// Matsunaga et al. (2015), p.2. The SP6 promoter and E01 are kept as one piece on purpose.
test("the 5′ regulatory region joins SPU and deSP6E01 over the 9 nt they share", () => {
  const five = fivePrimeRegion(system);
  assert.equal(five.error, undefined);
  const spu = system.secondPcrPrimers.SPU.sequence;
  const de = system.secondPcrPrimers.deSP6E01.sequence;
  assert.equal(spu.length, 21);
  assert.equal(spu.slice(-9), 'GGTGACACT');
  assert.equal(de.slice(0, 9), 'GGTGACACT');
  assert.equal(five.sequence.length, spu.length + de.length - 9);
  // the shared piece appears once, not twice
  assert.equal(five.sequence.split('GGTGACACT').length - 1, 1);
  assert.ok(five.sequence.startsWith(spu));
  assert.ok(five.sequence.endsWith(de));
  // and it ends with the 19 nt it shares with the 1st PCR product
  assert.equal(five.overlapWithFirstPcr, 'CCACCCACCACCACCAATG');
  assert.equal(five.overlapWithFirstPcr.length, system.overlaps.deSp6e01ToFirstPcr);
  assert.match(five.note, /Matsunaga/);
  assert.match(five.note, /not necessarily identical/);
  // the boundary between the promoter and the enhancer is not invented
  assert.equal(system.sp6, null);
  assert.equal(system.e01, null);
});

test('a change to the published sequences does not pass unnoticed', () => {
  const broken = {...system, secondPcrPrimers: {
    SPU: {sequence: 'GCGTAGCATTTAGGTGACAAA'}, deSP6E01: system.secondPcrPrimers.deSP6E01,
  }};
  assert.equal(fivePrimeRegion(broken).error, 'spu-overlap-does-not-match');
  const noPrimers = {...system, secondPcrPrimers: {SPU: null, deSP6E01: null}};
  assert.equal(fivePrimeRegion(noPrimers).error, 'second-pcr-primers-unknown');
  // without them the tool still gives the 1st PCR product, and says the 5' end is unknown
  const t = expressionTemplate(selectRegion(cds), {condition: 'A', system: noPrimers});
  assert.equal(t.fivePrimeKnown, false);
  assert.equal(t.sequence, t.firstPcrProduct);
});

/* ---------- reading a CDS ---------- */

test('a CDS is read as the manual describes it', () => {
  const info = inspectCds(cds);
  assert.equal(info.length, 477);
  assert.equal(info.codingLength, 474);
  assert.equal(info.proteinLength, 158);
  assert.equal(info.startCodon, 'ATG');
  assert.equal(info.stopCodon, 'TAA');
  assert.ok(info.endsWithStop && info.inFrame && info.usable);
  assert.deepEqual(info.notes, []);
});

test('a broken CDS is reported, not quietly fixed', () => {
  assert.ok(inspectCds('ATGAAA' + 'TAA' + 'A').notes.includes('not-a-multiple-of-three'));
  assert.ok(inspectCds('ATGTAAAAATAA').notes.includes('internal-stop-codon'));
  assert.ok(inspectCds('AAACCCTAA').notes.includes('no-start-codon'));
  assert.ok(inspectCds('ATGAAACCC').notes.includes('no-stop-codon'));
  assert.ok(inspectCds('ATGNNNTAA').notes.includes('ambiguous-bases'));
  assert.equal(inspectCds('ATGTAAAAATAA').usable, false);
  assert.equal(selectRegion('ATGTAAAAATAA').error, 'unusable-cds');
});

test('a region is taken by amino acid number, and gets its own ATG when it needs one', () => {
  const full = selectRegion(cds);
  assert.equal(full.coding.length, 474);
  assert.equal(full.addedStart, false);
  assert.equal(full.protein.length, 158);

  // 50–158 aa of a 158 aa protein: 109 residues, 327 bp
  const mature = selectRegion(cds, {mode: 'mature', from: 50, to: 158});
  assert.equal(mature.coding.length, 327);
  assert.equal(mature.protein.length, 110, 'the added methionine counts');
  assert.equal(mature.addedStart, true);
  assert.equal(mature.orf.slice(0, 3), 'ATG');
  assert.equal(mature.protein.slice(1), full.protein.slice(49));

  assert.equal(selectRegion(cds, {mode: 'custom', from: 10, to: 500}).error, 'region-out-of-range');
  assert.equal(selectRegion(cds, {mode: 'custom', from: 10, to: 10}).error, 'region-out-of-range');
});

/* ---------- the template ---------- */

test('the 1st PCR product carries the tails and keeps the reading frame', () => {
  const region = selectRegion(cds);
  const product = firstPcrProduct(region, system);
  assert.equal(product.sequence.length, 16 + 474 + 21);
  assert.ok(product.sequence.startsWith(system.forwardTail));
  assert.ok(product.sequence.endsWith('CACCATCATCACCACCACTAA'));
  const orf = product.sequence.slice(product.sequence.indexOf('ATG'));
  assert.equal(orf.length % 3, 0);
  assert.equal(translate(orf), region.protein + 'HHHHHH*');
});

test('the 2nd PCR adds the 5′ region once, over the sequence the two share', () => {
  const region = selectRegion(cds);
  const five = fivePrimeRegion(system).sequence;
  const a = expressionTemplate(region, {condition: 'A', system});
  assert.ok(a.fivePrimeKnown);
  assert.ok(a.sequence.startsWith(five));
  // the 19 nt in common are written once: the whole is shorter than the two pieces put together
  assert.equal(a.length, five.length + a.firstPcrProduct.length - 19);
  assert.equal(a.length, 594);
  assert.equal(a.sequence.split('CCACCCACCACCACCAATG').length - 1, 1);
  assert.equal(a.sequence.split(system.secondPcrPrimers.SPU.sequence).length - 1, 1);
  // the start codon is the ATG at the end of deSP6E01
  assert.equal(a.orfStart, five.length - 3);
  assert.equal(a.sequence.slice(a.orfStart, a.orfStart + 3), 'ATG');
});

test('both conditions give the same protein, and only B carries the 3′-UTR', () => {
  const region = selectRegion(cds);
  const a = expressionTemplate(region, {condition: 'A', system});
  const b = expressionTemplate(region, {condition: 'B', system});
  assert.ok(a.check.ok, a.check.problems.join());
  assert.ok(b.check.ok, b.check.problems.join());
  assert.equal(a.check.protein, b.check.protein);
  assert.equal(a.check.protein, region.protein + 'HHHHHH');
  assert.equal(b.length - a.length, 80);
  assert.ok(b.sequence.endsWith(shortUtr(system).sequence));
});

test('a template that does not say what it should is rejected', () => {
  const region = selectRegion(cds);
  const template = expressionTemplate(region, {condition: 'A', system});
  const good = template.sequence;
  const at = {condition: 'A', system, orfStart: template.orfStart};
  assert.ok(verifyTemplate(good, region, at).ok);
  // one base dropped inside the CDS shifts the frame
  const shifted = good.slice(0, 150) + good.slice(151);
  assert.ok(verifyTemplate(shifted, region, at).problems.includes('protein-does-not-match'));
  // the His6 tag removed
  assert.equal(verifyTemplate(good.slice(0, good.length - 21), region, at).ok, false);
  // condition B without its 3'-UTR
  assert.ok(verifyTemplate(good, region, {...at, condition: 'B'}).problems.includes("3'-utr-missing"));
});

/* ---------- the melting temperature ---------- */

// The same conditions NCBI Primer-BLAST uses, so that the numbers can be compared directly with the
// ones the laboratory already has. These two primers are the ones in the manual.
test('the melting temperature agrees with Primer-BLAST', () => {
  assert.equal(tm(manualF.slice(16)).toFixed(2), '65.37');   // Primer-BLAST: 65.37 °C, 28 nt
  assert.equal(tm(manualR.slice(21)).toFixed(2), '65.67');   // Primer-BLAST: 65.67 °C, 23 nt
  // and the conditions are the ones that produce those numbers
  assert.equal(DEFAULTS.monovalent, 50);
  assert.equal(DEFAULTS.divalent, 1.5);
  assert.equal(DEFAULTS.dntp, 0.6);
  assert.equal(DEFAULTS.oligo, 50);
});

/* ---------- designing primers ---------- */

test('the primers of the manual are among the candidates for this gene', () => {
  const region = selectRegion(cds);
  const forwards = candidates(region, 1, {maxLength: 32});
  const reverses = candidates(region, -1, {maxLength: 32});
  assert.ok(forwards.some(c => c.sequence === manualF), 'the forward primer of the manual');
  assert.ok(reverses.some(c => c.sequence === manualR), 'the reverse primer of the manual');
  assert.ok(region.coding.startsWith(manualF.slice(16)));
  assert.ok(region.coding.endsWith(reverseComplement(manualR.slice(21))));
});

test('the manual primers rebuild the 1st PCR product of the manual', () => {
  const region = selectRegion(cds);
  const annealF = manualF.slice(16), annealR = reverseComplement(manualR.slice(21));
  const start = region.coding.indexOf(annealF);
  const end = region.coding.lastIndexOf(annealR) + annealR.length;
  const middle = region.coding.slice(start + annealF.length, end - annealR.length);
  const product = manualF + middle + reverseComplement(manualR);
  assert.equal(product, expressionTemplate(region, {condition: 'A', system}).firstPcrProduct);
  assert.equal(translate(product.slice(product.indexOf('ATG'))), region.protein + 'HHHHHH*');
  // the protein with the tag is 164 aa, as the manual says
  assert.equal(region.protein.length + 6, 164);
});

test('a designed pair passes the preferred conditions for this gene', () => {
  const region = selectRegion(cds);
  const r = designPrimers(region, {});
  assert.equal(r.error, undefined);
  assert.equal(r.grade, 'PASS');
  assert.equal(r.range, 'preferred');
  assert.deepEqual(r.reasons, []);
  assert.ok(r.orderable);
  for (const p of [r.forward, r.reverse]){
    assert.ok(p.annealingLength >= PREFERRED.minLength && p.annealingLength <= PREFERRED.maxLength);
    assert.ok(p.tm >= PREFERRED.minTm && p.tm <= PREFERRED.maxTm, `tm ${p.tm}`);
    assert.ok(p.gc >= PREFERRED.minGc && p.gc <= PREFERRED.maxGc);
    assert.ok(p.length <= DEFAULTS.maxOligoLength);
    assert.deepEqual(p.failed, []);
  }
  assert.ok(r.diff <= PREFERRED.maxTmDiff);
  // the annealing parts sit exactly at the two ends of the region: the ends are never moved
  assert.ok(region.coding.startsWith(r.forward.annealing));
  assert.ok(region.coding.endsWith(reverseComplement(r.reverse.annealing)));
  // the melting temperature is of the annealing part, not of the whole oligo with its tail
  assert.equal(r.forward.tm, tm(r.forward.annealing, DEFAULTS));
  assert.notEqual(r.forward.tm, tm(r.forward.sequence, DEFAULTS));
});

// The ends of the region are fixed, so for some sequences no length satisfies the preferred
// conditions. The search then widens, and says so.
test('a sequence that needs the extended range is marked WARNING, with the reasons', () => {
  const region = selectRegion(read('synthetic-extended-range.fa'));
  const r = designPrimers(region, {});
  assert.equal(r.grade, 'WARNING');
  assert.equal(r.range, 'extended');
  assert.ok(r.orderable, 'a warning can still be ordered, once the user has looked at it');
  assert.ok(r.reasons.includes('extended-range'));
  // the reasons name the conditions, and say which primer they belong to
  assert.ok(r.reasons.some(x => x.startsWith('forward:') || x.startsWith('reverse:')));
  assert.ok(r.reasons.includes('tmDifference'));
  for (const p of [r.forward, r.reverse]){
    assert.ok(p.annealingLength >= EXTENDED.minLength && p.annealingLength <= EXTENDED.maxLength);
    assert.ok(p.tm >= EXTENDED.minTm && p.tm <= EXTENDED.maxTm);
    assert.deepEqual(p.failed, [], 'inside the extended range nothing is failing');
  }
  assert.ok(r.diff <= EXTENDED.maxTmDiff);
  // every condition is measured, whether it passed or not
  assert.deepEqual(Object.keys(r.forward.checks), ['length', 'tm', 'gc', 'run', 'selfComplementarity',
    'endComplementarity', 'hairpin', 'oligoLength']);
  assert.equal(r.forward.checks.tm.preferred, false);
  assert.equal(r.forward.checks.tm.ok, true);
});

test('when nothing fits even the extended range the result is FAIL, with the best pair and why', () => {
  const region = selectRegion(cds);
  const r = designPrimers(region, {minGc: 90});
  assert.equal(r.grade, 'FAIL');
  assert.equal(r.orderable, false);
  assert.ok(r.reasons.includes('forward:gc'));
  assert.ok(r.reasons.includes('reverse:gc'));
  // the best candidate is still there to look at
  assert.ok(r.forward.sequence.length > 0 && r.reverse.sequence.length > 0);
  assert.equal(r.forward.checks.gc.ok, false);
});

test('only the C-terminal His6 tag is offered, because the common primer assumes it', () => {
  const region = selectRegion(cds);
  assert.equal(designPrimers(region, {tag: 'N-his6'}).error, 'tag-not-supported');
  assert.equal(designPrimers(region, {tag: 'none'}).error, 'tag-not-supported');
});

test('the crude complementarity score counts paired bases, including at the 3′ end', () => {
  assert.equal(complementarity('AAAAAA', 'TTTTTT').any, 6);
  assert.equal(complementarity('AAAAAA', 'TTTTTT').end, 6);
  assert.equal(complementarity('AAAAAA', 'AAAAAA').any, 0);
  assert.equal(complementarity('CCCCCCGGGG', 'CCCC').end, 4);
});

/* ---------- primers the user supplies ---------- */

test('primers given by hand are checked against the CDS and the reading frame', () => {
  const r = manualPrimers(cds, {forward: manualF, reverse: manualR, condition: 'B'});
  assert.equal(r.error, undefined);
  assert.equal(r.grade, 'PASS');
  assert.ok(r.manual);
  assert.deepEqual(r.problems, []);
  assert.ok(r.forward.hadTail && r.reverse.hadTail);
  assert.equal(r.forward.tm.toFixed(2), '65.37');
  assert.equal(r.reverse.tm.toFixed(2), '65.67');
  assert.ok(r.template.check.ok);
  assert.equal(r.template.check.protein, r.region.protein + 'HHHHHH');
});

test('the common tail may be left off', () => {
  const bare = manualPrimers(cds, {forward: manualF.slice(16), reverse: manualR.slice(21)});
  assert.equal(bare.grade, 'PASS');
  assert.equal(bare.forward.hadTail, false);
  assert.equal(bare.forward.sequence, manualF, 'the tail is put back on');
  assert.equal(bare.reverse.sequence, manualR);
  // and lower case or spaces do not matter
  const messy = manualPrimers(cds, {forward: ' atg cagtcgatgaaagaaacagcttcga ', reverse: manualR});
  assert.equal(messy.grade, 'PASS');
  assert.equal(messy.forward.annealing, manualF.slice(16));
});

test('a primer that does not belong to the region is reported, with what is wrong', () => {
  const inside = cds.slice(60, 85); // not at the start of the region
  assert.ok(manualPrimers(cds, {forward: inside, reverse: manualR}).problems
    .includes('forward-does-not-start-the-region'));
  // the forward primer given on the wrong strand
  const wrongStrand = reverseComplement(cds.slice(0, 25));
  assert.ok(manualPrimers(cds, {forward: wrongStrand, reverse: manualR}).problems
    .includes('forward-on-the-wrong-strand'));
  // a sequence from somewhere else altogether
  assert.ok(manualPrimers(cds, {forward: 'ACGTACGTACGTACGTACGTACGT', reverse: manualR}).problems
    .includes('forward-not-in-the-cds'));
  // the reverse primer not at the end of the region
  assert.ok(manualPrimers(cds, {forward: manualF, reverse: reverseComplement(cds.slice(100, 125))})
    .problems.includes('reverse-does-not-end-the-region'));
  for (const bad of [{forward: inside, reverse: manualR}]){
    const r = manualPrimers(cds, bad);
    assert.equal(r.grade, 'FAIL');
    assert.equal(r.orderable, false);
    assert.equal(r.template, null, 'no template is built from primers that do not fit');
  }
  // a primer that keeps the natural stop codon would put a stop before His6
  const withStop = reverseComplement(cds.slice(cds.length - 23));
  const kept = manualPrimers(cds, {forward: manualF, reverse: withStop});
  assert.equal(kept.grade, 'FAIL');
  assert.ok(kept.problems.includes('reverse-keeps-the-native-stop-codon'));
});

// A primer designed elsewhere is not rejected for a melting temperature outside our conditions.
test('conditions are reported for a supplied primer, not enforced', () => {
  const short = cds.slice(0, 18); // 18 nt: outside the preferred length
  const r = manualPrimers(cds, {forward: short, reverse: manualR});
  assert.equal(r.grade, 'WARNING');
  assert.ok(r.orderable);
  assert.deepEqual(r.problems, [], 'the construction is sound; only the conditions are off');
  assert.ok(r.reasons.some(x => x.startsWith('forward:')));
  assert.ok(r.template.check.ok, 'the template is still built and checked');
});

/* ---------- one call ---------- */

test('one call gives the region, the primers, both templates and the warning', () => {
  const r = design(cds, {condition: 'B'});
  assert.equal(r.error, undefined);
  assert.equal(r.grade, 'PASS');
  assert.ok(r.template.check.ok);
  assert.ok(r.sameProtein);
  assert.equal(r.universalReverse.name, 'CFS_Universal_R_B');
  assert.match(r.warning, /not yet been tested/);
  assert.equal(r.template.length, r.other.length + 80);
});

test('the same call takes primers given by hand', () => {
  const r = design(cds, {forward: manualF, reverse: manualR, condition: 'A'});
  assert.ok(r.manual);
  assert.equal(r.grade, 'PASS');
  assert.equal(r.universalReverse.name, 'CFS_Universal_R_A');
  assert.match(r.warning, /not yet been tested/);
});
