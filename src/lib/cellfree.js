/* Cell-Free Primer Designer — the calculations, with no DOM.

   Templates for wheat germ cell-free protein synthesis are made from a CDS by two rounds of PCR,
   without cloning. The gene-specific primers carry common 5' tails; the second round adds the SP6
   promoter and the E01 translational enhancer at the 5' end, and (in condition B) a short 3'-UTR.

   Nothing in here is specific to a browser, so the same file can be tested with node --test.

   NOT YET VERIFIED AT THE BENCH: the common reverse primer that doubles as the His6 tag, and the
   short 3'-UTR of condition B. Every result must carry that warning. */

import {reverseComplement, translate, GC, longestRun, isStop} from './sequence.js';
import {tm, tmConditions, TM_DEFAULTS} from './tm.js';

export const VERSION = '0.9';

export const WARNING = "The common reverse primer and the short 3'-UTR have not yet been tested experimentally.";

/* ---------- The expression system ----------
   Every sequence that belongs to one system lives here, so that nothing is hard-coded elsewhere and
   the set can be changed as the experiments settle. */

export const WHEAT_GERM_SPLIT_PCR = {
  key: 'wheat-germ-split-pcr',
  name: 'Wheat germ cell-free protein synthesis — Split PCR method',
  // 5' tail of the 1st PCR forward primer (16 nt). Part of the overlap with deSP6E01.
  forwardTail: 'CCACCCACCACCACCA',
  // 5' tail of the 1st PCR reverse primer (21 nt): the reverse complement of His6 and a stop codon.
  his6StopTail: 'TTAGTGGTGGTGATGATGGTG',
  universalReverse: {
    // Condition A: no 3'-UTR. The same 21 nt as the tail above.
    A: {name: 'CFS_Universal_R_A', sequence: 'TTAGTGGTGGTGATGATGGTG'},
    // Condition B: 80 nt of short 3'-UTR (reverse complement) followed by the same 21 nt.
    B: {
      name: 'CFS_Universal_R_B',
      sequence: 'ACTACCTGATATAGGAAGGCCGGATAAGACGCGACCGGCGTCGCATCCGGCGCTAGCCGTAAATTCTATACAAAAACTTA'
        + 'TTAGTGGTGGTGATGATGGTG',
    },
  },
  /* The two primers of the 2nd PCR, as published in Matsunaga et al. (2015) Front Microbiol 6:1220,
     p.2, "Construction of in vitro Transcription Templates". These are the sequences of that paper;
     they are not claimed to be identical to those of the Split PCR Primers Set sold today. */
  secondPcrPrimers: {
    SPU: {name: 'SPU', sequence: 'GCGTAGCATTTAGGTGACACT'},
    deSP6E01: {
      name: 'deSP6E01',
      sequence: 'GGTGACACTATAGAACTCACCTATCTCCCCAACACCTAATAACATTCAATCACTCTTTCCACTAACCACCTCC'
        + 'ACCCACCACCACCAATG',
    },
  },
  /* The SP6 promoter and the E01 enhancer are kept together as one 5' regulatory region: where one
     ends and the other begins cannot be read off the paper, and splitting them by guesswork would
     put a boundary into the records that nobody has checked. */
  sp6: null,
  e01: null,
  reference: 'Matsunaga S, et al. (2015) Front Microbiol 6:1220. https://doi.org/10.3389/fmicb.2015.01220',
  overlaps: {
    spuToDeSp6e01: 9,       // GGTGACACT
    deSp6e01ToFirstPcr: 19, // CCACCCACCACCACCAATG
  },
};

export const SYSTEMS = [WHEAT_GERM_SPLIT_PCR];

/* ---------- Design conditions ----------
   The two ends of the expression region are fixed: they are what the experiment is about, and are
   never moved to reach a nicer melting temperature. Only the length of the annealing part changes,
   so for some sequences no length satisfies the preferred conditions. The search then widens to the
   extended range, and the result is marked rather than silently accepted. */

export const PREFERRED = {
  minLength: 20, maxLength: 30,
  minTm: 58, maxTm: 68, maxTmDiff: 2,
  minGc: 40, maxGc: 65,
};

export const EXTENDED = {
  minLength: 18, maxLength: 35,
  minTm: 55, maxTm: 75, maxTmDiff: 5,
  minGc: 30, maxGc: 80,
};

export const DEFAULTS = {
  ...PREFERRED,
  optTm: 63,
  maxOligoLength: 120,
  maxRun: 5,          // longest run of one base in the annealing part
  maxSelfScore: 8,    // see complementarity(): a count of paired bases, not a free energy
  maxEndScore: 4,     // the same crude count, over the pairing that reaches the 3' end
  tag: 'C-his6',      // the only tag the common reverse primer supports
  condition: 'A',
  ...TM_DEFAULTS,
};

export const GRADES = {pass: 'PASS', warning: 'WARNING', fail: 'FAIL'};

/* ---------- Reading a CDS ---------- */

/* What is wrong with a coding sequence, if anything. The sequence is taken as given: nothing is
   trimmed here. */
export function inspectCds(sequence){
  const seq = (sequence || '').toUpperCase();
  const notes = [];
  const ambiguous = (seq.match(/[^ACGT]/g) || []).length;
  const endsWithStop = seq.length >= 3 && isStop(seq.slice(-3));
  const coding = endsWithStop ? seq.slice(0, -3) : seq;
  const inFrame = coding.length % 3 === 0;
  const protein = translate(coding);
  const internalStop = protein.indexOf('*');
  if (!seq) notes.push('empty');
  if (ambiguous) notes.push('ambiguous-bases');
  if (!inFrame) notes.push('not-a-multiple-of-three');
  if (!seq.startsWith('ATG')) notes.push('no-start-codon');
  if (!endsWithStop) notes.push('no-stop-codon');
  if (internalStop >= 0) notes.push('internal-stop-codon');
  return {
    sequence: seq,
    coding,                       // without the native stop codon
    length: seq.length,
    codingLength: coding.length,
    protein,
    proteinLength: protein.replace(/\*/g, '').length,
    gc: GC(seq),
    startCodon: seq.slice(0, 3),
    stopCodon: endsWithStop ? seq.slice(-3) : '',
    endsWithStop,
    inFrame,
    ambiguous,
    internalStopAt: internalStop >= 0 ? internalStop + 1 : null,
    notes,
    usable: inFrame && !ambiguous && internalStop < 0 && seq.length >= 6,
  };
}

/* The part of the CDS to express, chosen by amino acid number (1-based, inclusive).
   mode 'full' takes the whole coding sequence; 'mature' and 'custom' take from..to.
   A region that does not start at the natural start codon needs an ATG of its own: `addedStart`
   says so, and the forward primer carries it. */
export function selectRegion(cds, {mode = 'full', from = 1, to = null} = {}){
  const info = inspectCds(cds);
  if (!info.usable) return {error: 'unusable-cds', info};
  const total = info.coding.length / 3;
  const first = mode === 'full' ? 1 : Math.round(from);
  const last = mode === 'full' ? total : Math.round(to ?? total);
  if (!(first >= 1 && last <= total && first < last)) return {error: 'region-out-of-range', info};
  const coding = info.coding.slice((first - 1) * 3, last * 3);
  const addedStart = !coding.startsWith('ATG');
  return {
    info,
    mode,
    from: first,
    to: last,
    coding,                               // the CDS of the region, without any stop codon
    addedStart,
    orf: (addedStart ? 'ATG' : '') + coding,
    protein: (addedStart ? 'M' : '') + translate(coding),
  };
}

/* ---------- The expression template ---------- */

/* The sense strand that the 1st PCR gives: the forward tail, the ORF, then His6 and a stop codon. */
export function firstPcrProduct(region, system = WHEAT_GERM_SPLIT_PCR){
  const his6Stop = reverseComplement(system.his6StopTail);
  return {
    sequence: system.forwardTail + region.orf + his6Stop,
    parts: [
      {name: 'forward tail', sequence: system.forwardTail},
      ...(region.addedStart ? [{name: 'added ATG', sequence: 'ATG'}] : []),
      {name: 'CDS', sequence: region.coding},
      {name: 'His6', sequence: his6Stop.slice(0, 18)},
      {name: 'stop', sequence: his6Stop.slice(18)},
    ],
  };
}

/* What condition B adds after the stop codon: the short 3'-UTR, read off the universal reverse primer
   so that the two can never disagree. */
export function shortUtr(system = WHEAT_GERM_SPLIT_PCR){
  const b = system.universalReverse.B.sequence;
  const tail = system.his6StopTail;
  if (!b.endsWith(tail)) return {error: 'universal-reverse-b-does-not-end-with-his6-stop'};
  return {sequence: reverseComplement(b.slice(0, b.length - tail.length))};
}

/* The 5' regulatory region the 2nd PCR adds: SPU and deSP6E01 joined over the 9 nt they share, with
   the SP6 promoter and E01 left as one piece. An error is returned rather than a sequence if the
   stated overlaps are not actually there, so that a change to the sequences cannot pass unnoticed. */
export function fivePrimeRegion(system = WHEAT_GERM_SPLIT_PCR){
  const spu = system.secondPcrPrimers?.SPU?.sequence;
  const de = system.secondPcrPrimers?.deSP6E01?.sequence;
  if (!spu || !de) return {error: 'second-pcr-primers-unknown'};
  const n = system.overlaps.spuToDeSp6e01;
  if (spu.slice(-n) !== de.slice(0, n)) return {error: 'spu-overlap-does-not-match'};
  const m = system.overlaps.deSp6e01ToFirstPcr;
  const overlapWithFirstPcr = de.slice(-m);
  if (overlapWithFirstPcr !== system.forwardTail + 'ATG'){
    return {error: 'desp6e01-does-not-end-with-the-forward-tail'};
  }
  return {
    sequence: spu + de.slice(n),
    overlapWithFirstPcr,
    parts: [
      {name: 'SPU', sequence: spu},
      {name: "5' regulatory region (SP6 promoter and E01)", sequence: de.slice(n, de.length - m)},
    ],
    note: "The SP6 promoter and E01 are kept as one 5' regulatory region. Sequences from Matsunaga "
      + 'et al. (2015); not necessarily identical to the Split PCR Primers Set sold today.',
  };
}

/* The whole template: the 5' regulatory region, the 1st PCR product joined over the sequence the two
   share, and (in condition B) the short 3'-UTR. A shared part is never written twice. */
export function expressionTemplate(region, {condition = 'A', system = WHEAT_GERM_SPLIT_PCR} = {}){
  const first = firstPcrProduct(region, system);
  const utr = condition === 'B' ? shortUtr(system) : {sequence: ''};
  if (utr.error) return {error: utr.error};
  const threePrime = first.sequence + utr.sequence;
  const five = fivePrimeRegion(system);
  const known = !five.error;
  if (!known && five.error !== 'second-pcr-primers-unknown') return {error: five.error};
  let sequence = threePrime;
  let orfStart = system.forwardTail.length;
  let parts = [...first.parts];
  if (known){
    const overlap = five.overlapWithFirstPcr;
    if (!threePrime.startsWith(overlap)) return {error: 'first-pcr-product-does-not-carry-the-overlap'};
    sequence = five.sequence + threePrime.slice(overlap.length);
    // The ATG at the end of deSP6E01 is the start codon, and is not written again.
    orfStart = five.sequence.length - 3;
    /* The 19 nt the two share — the forward tail and the start codon — are already the first parts of
       the 1st PCR product, and five.parts stops short of them, so the two lists simply follow each
       other and together spell the template out exactly. */
    parts = [...five.parts, ...first.parts];
  }
  if (utr.sequence) parts.push({name: "short 3'-UTR", sequence: utr.sequence});
  const check = verifyTemplate(sequence, region, {condition, system, orfStart});
  return {
    condition,
    firstPcrProduct: first.sequence,
    firstPcrLength: first.sequence.length,
    parts,
    sequence,
    length: sequence.length,
    fivePrime: known ? five.sequence : null,
    fivePrimeKnown: known,
    fivePrimeNote: known ? five.note
      : 'The 2nd PCR primers are not known, so only the 1st PCR product is shown.',
    orfStart,
    check,
  };
}

/* Reads the finished template back and checks that it says what it should: one open reading frame
   from the start codon, the region's own protein, then His6 and a stop. */
export function verifyTemplate(sequence, region,
  {condition = 'A', system = WHEAT_GERM_SPLIT_PCR, orfStart = null} = {}){
  const problems = [];
  const start = orfStart === null ? sequence.indexOf('ATG') : orfStart;
  if (start < 0 || sequence.slice(start, start + 3) !== 'ATG') problems.push('no-start-codon');
  const orf = start >= 0 ? sequence.slice(start) : '';
  const protein = translate(orf);
  const stopAt = protein.indexOf('*');
  if (stopAt < 0) problems.push('no-stop-codon');
  const made = stopAt >= 0 ? protein.slice(0, stopAt) : protein;
  const expected = region.protein + 'HHHHHH';
  if (made !== expected) problems.push('protein-does-not-match');
  if (made.includes('X')) problems.push('ambiguous-codon');
  const utr = condition === 'B' ? shortUtr(system) : {sequence: ''};
  if (!utr.error && utr.sequence && !sequence.endsWith(utr.sequence)) problems.push("3'-utr-missing");
  if (condition === 'A' && !sequence.endsWith(reverseComplement(system.his6StopTail))){
    problems.push('does-not-end-at-the-stop-codon');
  }
  return {
    ok: problems.length === 0,
    problems,
    protein: made,
    expectedProtein: expected,
    orfStart: start,
    orfLength: stopAt >= 0 ? (stopAt + 1) * 3 : null,
  };
}

/* ---------- Gene-specific primers ----------
   The ends of the region are fixed, so only the length of the annealing part can change. */

/* A crude count of how many bases two sequences can pair over, in the best alignment of one against
   the reverse of the other. This is NOT a free energy and must never be presented as one; it only
   sorts out the obviously bad primers. `end` counts only the pairing that includes the 3' end. */
export function complementarity(a, b){
  // b is read 3'->5' against a, as the two strands of a duplex lie.
  const x = a.toUpperCase(), y = Array.from(b.toUpperCase()).reverse().join('');
  const pair = (p, q) => (p === 'A' && q === 'T') || (p === 'T' && q === 'A')
    || (p === 'G' && q === 'C') || (p === 'C' && q === 'G');
  let best = 0, end = 0;
  for (let shift = -(y.length - 1); shift < x.length; shift++){
    let run = 0, runAtEnd = 0;
    for (let i = 0; i < x.length; i++){
      const j = i - shift;
      if (j < 0 || j >= y.length) { run = 0; continue; }
      if (pair(x[i], y[j])){
        run++;
        if (run > best) best = run;
        if (i === x.length - 1) runAtEnd = run;
      } else run = 0;
    }
    if (runAtEnd > end) end = runAtEnd;
  }
  return {any: best, end};
}

export const selfComplementarity = s => complementarity(s, s);
/* The same crude measure, of the sequence folded back on itself. It is reported separately because a
   hairpin and a self-dimer are different things, even though this measure cannot tell them apart. */
export const hairpin = s => complementarity(s, s).any;

const within = (value, low, high) => value !== null && value >= low && value <= high;

/* One primer, measured. `checks` says for every condition what the value was, whether it is inside
   the range in use and whether it is inside the preferred range, so that a warning can name the
   condition that caused it. */
function measure(annealing, tail, settings){
  const s = settings;
  const sequence = tail + annealing;
  const temperature = tm(annealing, s);
  const gc = GC(annealing);
  const self = selfComplementarity(annealing);
  const fullSelf = selfComplementarity(sequence);
  const fold = hairpin(sequence);
  const run = longestRun(annealing);
  const checks = {
    length: {value: annealing.length, ok: within(annealing.length, s.minLength, s.maxLength),
      preferred: within(annealing.length, PREFERRED.minLength, PREFERRED.maxLength)},
    tm: {value: temperature, ok: within(temperature, s.minTm, s.maxTm),
      preferred: within(temperature, PREFERRED.minTm, PREFERRED.maxTm)},
    gc: {value: gc, ok: within(gc, s.minGc, s.maxGc),
      preferred: within(gc, PREFERRED.minGc, PREFERRED.maxGc)},
    run: {value: run, ok: run <= s.maxRun, preferred: run <= s.maxRun},
    selfComplementarity: {value: self.any, ok: self.any <= s.maxSelfScore,
      preferred: self.any <= s.maxSelfScore},
    endComplementarity: {value: self.end, ok: self.end <= s.maxEndScore,
      preferred: self.end <= s.maxEndScore},
    hairpin: {value: fold, ok: fold <= s.maxSelfScore, preferred: fold <= s.maxSelfScore},
    oligoLength: {value: sequence.length, ok: sequence.length <= s.maxOligoLength,
      preferred: sequence.length <= s.maxOligoLength},
  };
  const failed = Object.entries(checks).filter(([, c]) => !c.ok).map(([k]) => k);
  const outsidePreferred = Object.entries(checks).filter(([, c]) => c.ok && !c.preferred).map(([k]) => k);
  return {
    annealing, annealingLength: annealing.length, sequence, length: sequence.length,
    tm: temperature, gc, run, self, fullSelf, hairpin: fold,
    checks, failed, outsidePreferred,
    penalty: temperature === null ? Infinity : Math.abs(temperature - s.optTm) + failed.length * 20,
  };
}

/* Every candidate annealing length for one end. `direction` is 1 for the forward primer (annealing to
   the start of the region) or -1 for the reverse primer (the end of the region). */
export function candidates(region, direction, settings = {}){
  const s = {...DEFAULTS, ...settings};
  const system = s.system || WHEAT_GERM_SPLIT_PCR;
  const coding = region.coding;
  const tail = direction === 1 ? system.forwardTail + (region.addedStart ? 'ATG' : '') : system.his6StopTail;
  const out = [];
  for (let length = s.minLength; length <= s.maxLength; length++){
    if (length > coding.length) break;
    const annealing = direction === 1
      ? coding.slice(0, length)
      : reverseComplement(coding.slice(coding.length - length));
    out.push({direction, ...measure(annealing, tail, s)});
  }
  out.sort((a, b) => a.penalty - b.penalty);
  return out;
}

/* The best pair under one set of conditions. */
function bestPair(region, settings){
  const s = settings;
  const forwards = candidates(region, 1, s);
  const reverses = candidates(region, -1, s);
  if (!forwards.length || !reverses.length) return null;
  let best = null;
  for (const f of forwards){
    for (const r of reverses){
      const diff = f.tm === null || r.tm === null ? Infinity : Math.abs(f.tm - r.tm);
      const dimer = complementarity(f.annealing, r.annealing);
      const fullDimer = complementarity(f.sequence, r.sequence);
      const failed = [...f.failed.map(k => `forward:${k}`), ...r.failed.map(k => `reverse:${k}`)];
      if (!(diff <= s.maxTmDiff)) failed.push('tmDifference');
      if (dimer.any > s.maxSelfScore) failed.push('heterodimer');
      if (dimer.end > s.maxEndScore) failed.push('endHeterodimer');
      const penalty = f.penalty + r.penalty + diff + failed.length * 20;
      if (!best || penalty < best.penalty){
        best = {forward: f, reverse: r, diff, dimer, fullDimer, failed, penalty};
      }
    }
  }
  return best;
}

// Only the keys the caller actually set, so that an explicit setting is not overwritten by a range.
function pick(settings, range){
  const out = {};
  for (const key of Object.keys(range)) if (key in settings) out[key] = settings[key];
  return out;
}

function finish(pair, grade, reasons, range, settings){
  return {
    ...pair,
    grade: GRADES[grade],
    orderable: grade !== 'fail',
    reasons,
    range,
    ok: grade === 'pass',
    conditions: tmConditions(settings),
    settings,
  };
}

/* The gene-specific pair, searched first under the preferred conditions and then, if nothing fits,
   under the extended ones. The grade says which: PASS, WARNING (designed in the extended range, or
   with a condition that gives cause for concern) or FAIL (nothing fits even then). A FAIL still
   carries the best pair found and the reasons, so that it can be looked at — but it is marked as not
   ready to order. */
export function designPrimers(region, settings = {}){
  const s = {...DEFAULTS, ...settings};
  const chosen = {...s, ...PREFERRED, ...pick(settings, PREFERRED)};
  if (s.tag !== 'C-his6') return {error: 'tag-not-supported'};
  const preferred = bestPair(region, chosen);
  if (preferred && !preferred.failed.length) return finish(preferred, 'pass', [], 'preferred', s);
  const extended = bestPair(region, {...s, ...EXTENDED, ...pick(settings, EXTENDED)});
  if (extended && !extended.failed.length){
    const reasons = ['extended-range',
      ...extended.forward.outsidePreferred.map(k => `forward:${k}`),
      ...extended.reverse.outsidePreferred.map(k => `reverse:${k}`),
      ...(extended.diff > PREFERRED.maxTmDiff ? ['tmDifference'] : [])];
    return finish(extended, 'warning', reasons, 'extended', s);
  }
  const best = extended || preferred;
  if (!best) return {error: 'no-candidates'};
  return finish(best, 'fail', best.failed, extended ? 'extended' : 'preferred', s);
}

/* ---------- Primers the user supplies ----------
   For primers designed elsewhere (Primer-BLAST, an earlier order). The sequences are taken as they
   are: the conditions are reported, never used to reject a primer that is built correctly. A primer
   may be given with or without its common 5' tail. */
export function manualPrimers(cds, {forward, reverse, region: regionOptions = {}, condition = 'A',
  system = WHEAT_GERM_SPLIT_PCR, ...settings} = {}){
  const s = {...DEFAULTS, ...settings};
  const region = selectRegion(cds, regionOptions);
  if (region.error) return {error: region.error, info: region.info};
  const problems = [];
  const forwardTail = system.forwardTail + (region.addedStart ? 'ATG' : '');
  const strip = (primer, tail) => {
    const seq = (primer || '').toUpperCase().replace(/[^A-Z]/g, '');
    return seq.startsWith(tail) ? {annealing: seq.slice(tail.length), hadTail: true}
      : {annealing: seq, hadTail: false};
  };
  const f = strip(forward, forwardTail);
  const r = strip(reverse, system.his6StopTail);
  if (!f.annealing || !r.annealing) return {error: 'primer-missing', region};

  // The annealing parts must sit exactly at the two ends of the region, in the right orientation.
  if (!region.coding.startsWith(f.annealing)){
    problems.push(region.coding.includes(f.annealing) ? 'forward-does-not-start-the-region'
      : region.info.coding.includes(f.annealing) ? 'forward-outside-the-region'
      : reverseComplement(region.coding).includes(f.annealing) ? 'forward-on-the-wrong-strand'
      : 'forward-not-in-the-cds');
  }
  const reverseAnneal = reverseComplement(r.annealing);
  if (!region.coding.endsWith(reverseAnneal)){
    // Keeping the natural stop codon is the mistake to expect here, so it is named as such: it would
    // stop the ribosome before the His6 tag.
    problems.push(region.info.sequence.endsWith(reverseAnneal) && region.info.endsWithStop
        ? 'reverse-keeps-the-native-stop-codon'
      : region.coding.includes(reverseAnneal) ? 'reverse-does-not-end-the-region'
      : region.info.coding.includes(reverseAnneal) ? 'reverse-outside-the-region'
      : region.coding.includes(r.annealing) ? 'reverse-on-the-wrong-strand'
      : 'reverse-not-in-the-cds');
  }
  const forwardMeasured = {direction: 1, hadTail: f.hadTail, ...measure(f.annealing, forwardTail, s)};
  const reverseMeasured = {direction: -1, hadTail: r.hadTail,
    ...measure(r.annealing, system.his6StopTail, s)};
  const diff = Math.abs(forwardMeasured.tm - reverseMeasured.tm);
  const dimer = complementarity(forwardMeasured.annealing, reverseMeasured.annealing);
  const template = problems.length ? null : expressionTemplate(region, {condition, system});
  if (template?.error) problems.push(template.error);
  if (template && !template.check.ok) problems.push(...template.check.problems);

  // Conditions are reported, not enforced: a correctly built primer is still usable.
  const concerns = [
    ...forwardMeasured.failed.map(k => `forward:${k}`),
    ...reverseMeasured.failed.map(k => `reverse:${k}`),
    ...(!(diff <= s.maxTmDiff) ? ['tmDifference'] : []),
    ...(dimer.any > s.maxSelfScore ? ['heterodimer'] : []),
    ...(dimer.end > s.maxEndScore ? ['endHeterodimer'] : []),
  ];
  const grade = problems.length ? 'fail' : concerns.length ? 'warning' : 'pass';
  return {
    region,
    manual: true,
    forward: forwardMeasured,
    reverse: reverseMeasured,
    diff,
    dimer,
    grade: GRADES[grade],
    orderable: grade !== 'fail',
    problems,
    reasons: problems.length ? problems : concerns,
    template,
    conditions: tmConditions(s),
    settings: s,
  };
}

/* ---------- One target, start to finish ---------- */

export function design(cds, options = {}){
  const {region: regionOptions = {}, condition = 'A', system = WHEAT_GERM_SPLIT_PCR,
    forward = null, reverse = null, ...settings} = options;
  if (forward || reverse){
    const manual = manualPrimers(cds,
      {forward, reverse, region: regionOptions, condition, system, ...settings});
    if (manual.error) return manual;
    return {...manual, universalReverse: system.universalReverse[condition], warning: WARNING};
  }
  const region = selectRegion(cds, regionOptions);
  if (region.error) return {error: region.error, info: region.info};
  const primers = designPrimers(region, {...settings, system});
  if (primers.error) return {error: primers.error, region};
  const template = expressionTemplate(region, {condition, system});
  if (template.error) return {error: template.error, region, primers};
  // The two conditions must give the same protein; only the 3' end differs.
  const other = expressionTemplate(region, {condition: condition === 'B' ? 'A' : 'B', system});
  return {
    region,
    primers,
    grade: primers.grade,
    orderable: primers.orderable,
    template,
    other,
    sameProtein: other.check.protein === template.check.protein,
    universalReverse: system.universalReverse[condition],
    warning: WARNING,
  };
}
