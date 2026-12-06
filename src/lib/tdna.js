// T-DNA Primer Designer: genotyping primers (LP/RP) for T-DNA insertion lines. No DOM here.
// Primer3 picks the primers; this file prepares the template, the regions primers may come from,
// and the expected band sizes, and maps positions back onto the input sequence.
import {runPrimer3, pairs} from './primer3.js';

export const VERSION = '1.0';

/* ---------- Border primers ----------
   bpos: distance (bp) from the 5' end of the border primer to the insertion site, as in SIGnAL's "BPos".
   SALK and SAIL: the T-DNAs (pBIN-pROK2, pCSA110/pDAP101) have the same sequence around the left border,
   so each primer is placed on that sequence and measured from the same junction as LBb1.3 (110 bp, SIGnAL).
   GABI-Kat (pAC161, GenBank AJ537514): distance from the primer to the start of the left border repeat. */
export const BORDER_PRIMERS = [
  {id: 'LBb1.3', collection: 'SALK', sequence: 'ATTTTGCCGATTTCGGAAC', bpos: 110},
  {id: 'LBb1', collection: 'SALK', sequence: 'GCGTGGACCGCTTGCTGCAACT', bpos: 53},
  {id: 'LBa1', collection: 'SALK', sequence: 'TGGTTCACGTAGTGGGCCATCG', bpos: 252},
  {id: 'LB1', collection: 'SAIL', sequence: 'GCCTTTTCAGAAATGGATAAATAGCCTTGCTTCC', bpos: 92},
  {id: 'LB2', collection: 'SAIL', sequence: 'GCTTCCTATTATATCTTCCCAAATTACCAATACA', bpos: 64},
  {id: 'LB3', collection: 'SAIL', sequence: 'TAGCATCTGAATTTCATAACCAATCTCGATACAC', bpos: 24},
  {id: 'o8409', collection: 'GABI-Kat', sequence: 'ATATTGACCATCATACTCATTGC', bpos: 80},
  {id: 'o8474', collection: 'GABI-Kat', sequence: 'ATAATAACGCTGCGGACATCTACATTTT', bpos: 149},
];

// Defaults follow SIGnAL's T-DNA Primer Design.
export const DEFAULTS = {
  minSize: 18, optSize: 21, maxSize: 28,
  minTm: 53, optTm: 61, maxTm: 71,
  minGc: 20, maxGc: 80, gcClamp: 1,
  maxN: 300, ext5: 300, ext3: 300, zone: 200,
  count: 5,
  // 'primer3': Primer3 2.6 defaults (Tm by SantaLucia 1998 with salt correction; thermodynamic checks of
  // hairpins and dimers). 'signal': as the older Primer3 behind SIGnAL (Tm by Breslauer et al. 1986 without
  // salt correction; complementarity scored by alignment).
  calculation: 'primer3',
  // set the optimum Tm of LP and RP to the Tm of the border primer
  matchBorderTm: true,
};

// Primer3 tags for the calculation.
export const calculationTags = calculation => calculation === 'signal'
  ? {PRIMER_TM_FORMULA: 0, PRIMER_SALT_CORRECTIONS: 0, PRIMER_SALT_DIVALENT: 0, PRIMER_DNTP_CONC: 0, PRIMER_THERMODYNAMIC_OLIGO_ALIGNMENT: 0}
  : {};

// Tm of one oligo.
export async function oligoTm(sequence, calculation){
  const {tags} = await runPrimer3({
    PRIMER_TASK: 'check_primers', SEQUENCE_PRIMER: sequence, PRIMER_PICK_ANYWAY: 1,
    PRIMER_MIN_SIZE: 10, PRIMER_MAX_SIZE: 36, PRIMER_MIN_TM: 0, PRIMER_MAX_TM: 100,
    PRIMER_MIN_GC: 0, PRIMER_MAX_GC: 100, PRIMER_PRODUCT_SIZE_RANGE: '40-100000',
    ...calculationTags(calculation),
  });
  return Number(tags.PRIMER_LEFT_0_TM);
}

/* ---------- Sequences ---------- */
const COMPLEMENT = {A: 'T', C: 'G', G: 'C', T: 'A', N: 'N'};
export const reverseComplement = s => Array.from(s).reverse().map(c => COMPLEMENT[c] || 'N').join('');

// Keeps the bases of a sequence (upper case); other IUPAC codes become N. Returns {sequence, dropped}.
export function cleanSequence(text){
  let dropped = 0, sequence = '';
  for (const c of text.toUpperCase()){
    if ('ACGTN'.includes(c)) sequence += c;
    else if ('RYSWKMBDHVU'.includes(c)) sequence += c === 'U' ? 'T' : 'N';
    else if (!/[\s\d*\-.]/.test(c)) dropped++;
  }
  return {sequence, dropped};
}

// FASTA (or a bare sequence) to [{name, sequence}].
export function parseFasta(text){
  const records = [];
  let current = null;
  for (const line of text.split(/\r?\n/)){
    if (line.startsWith('>')){
      current = {name: line.slice(1).trim(), raw: ''};
      records.push(current);
    } else if (line.trim()){
      if (!current){ current = {name: '', raw: ''}; records.push(current); }
      current.raw += line;
    }
  }
  return records.map(r => ({name: r.name, sequence: cleanSequence(r.raw).sequence})).filter(r => r.sequence);
}

/* ---------- Placing a flanking sequence tag (FST) ----------
   The FST reads from the T-DNA border into the plant genome, so its first plant base marks the insertion,
   and the side it reads towards is where RP goes. Returns
   {site, direction, strand, vector, aligned, identity, ambiguous} or {error}.
   site: 0-based index in the template of the first plant base of the FST; direction: +1 if the FST reads
   towards higher positions of the template, −1 if towards lower ones; vector: FST bases before the match
   (usually border or vector sequence left in the read). */
export function locateFlank(template, fstText, k = 12){
  const fst = cleanSequence(fstText).sequence;
  if (fst.length < 30) return {error: 'fst-short'};
  if (template.length < k) return {error: 'fst-not-found'};
  const index = new Map();
  for (let i = 0; i + k <= template.length; i++){
    const word = template.slice(i, i + k);
    if (word.includes('N')) continue;
    const list = index.get(word);
    if (list) list.push(i); else index.set(word, [i]);
  }
  const candidates = [];
  for (const strand of [1, -1]){
    const query = strand === 1 ? fst : reverseComplement(fst);
    const votes = new Map();
    for (let i = 0; i + k <= query.length; i++){
      const hits = index.get(query.slice(i, i + k));
      if (!hits || hits.length > 50) continue;
      for (const t of hits){
        const d = t - i;
        const v = votes.get(d) || {count: 0, first: i, last: i};
        v.count++; v.last = i;
        votes.set(d, v);
      }
    }
    for (const [d, v] of votes) candidates.push({strand, query, d, ...v});
  }
  if (!candidates.length) return {error: 'fst-not-found'};
  candidates.sort((a, b) => b.count - a.count);
  const best = candidates[0];
  // too few seeds: fewer than 20 matching bases in a row
  if (best.count < 8) return {error: 'fst-not-found'};
  const {query, d} = best;
  const match = i => i >= 0 && i < query.length && d + i >= 0 && d + i < template.length && query[i] === template[d + i];
  let start = best.first, end = best.last + k - 1;
  while (match(start - 1)) start--;
  while (match(end + 1)) end++;
  let same = 0;
  for (let i = start; i <= end; i++) if (query[i] === template[d + i]) same++;
  const aligned = end - start + 1;
  // a short exact match can happen by chance; an FST should match over a longer stretch
  if (aligned < 40) return {error: 'fst-not-found'};
  // another place that matches nearly as well (a duplicated region); small shifts of the diagonal are indels
  const elsewhere = c => c.strand !== best.strand || Math.abs(c.d - d) > 20;
  const ambiguous = candidates.some(c => c !== best && elsewhere(c) && c.count >= best.count * 0.8);
  if (best.strand === 1){
    return {site: d + start, direction: 1, strand: '+', vector: start, aligned, identity: same / aligned, ambiguous};
  }
  // On the minus strand the start of the FST is the end of the reverse complement.
  return {site: d + end, direction: -1, strand: '-', vector: query.length - 1 - end, aligned, identity: same / aligned, ambiguous};
}

/* ---------- Design ----------
   As in SIGnAL's T-DNA Primer Design. The template is turned so that the FST reads to the right (the
   "oriented" template; o is the insertion site there). RP is taken from the zone after Ext3, and LP from the
   zone before MaxN and Ext5:
     [LP zone][Ext5][MaxN] o [Ext3][RP zone]
   MaxN allows for the insertion to lie up to MaxN bases left of the FST position (deletions and
   rearrangements at the insertion). Each zone is zone + 1 bases long, as in SIGnAL. */
export function designRegions(length, site, direction, s){
  const o = direction === 1 ? site : length - 1 - site;
  const left = {start: o - s.maxN - s.ext5 - s.zone, length: s.zone + 1};
  const right = {start: o + s.ext3, length: s.zone + 1};
  const needLeft = -left.start, needRight = right.start + right.length - length;
  if (needLeft > 0 || needRight > 0){
    return {error: 'short', needLeft: Math.max(0, needLeft), needRight: Math.max(0, needRight)};
  }
  return {oriented: o, left, right};
}

// Primer3 settings for LP/RP.
export function primer3Tags(oriented, regions, s){
  return {
    SEQUENCE_ID: 'tdna',
    SEQUENCE_TEMPLATE: oriented,
    SEQUENCE_PRIMER_PAIR_OK_REGION_LIST: `${regions.left.start},${regions.left.length},${regions.right.start},${regions.right.length}`,
    PRIMER_TASK: 'generic',
    PRIMER_PICK_LEFT_PRIMER: 1,
    PRIMER_PICK_INTERNAL_OLIGO: 0,
    PRIMER_PICK_RIGHT_PRIMER: 1,
    PRIMER_NUM_RETURN: s.count,
    PRIMER_MIN_SIZE: s.minSize, PRIMER_OPT_SIZE: s.optSize, PRIMER_MAX_SIZE: s.maxSize,
    PRIMER_MIN_TM: s.minTm, PRIMER_OPT_TM: s.optTm, PRIMER_MAX_TM: s.maxTm,
    PRIMER_MIN_GC: s.minGc, PRIMER_MAX_GC: s.maxGc, PRIMER_GC_CLAMP: s.gcClamp,
    PRIMER_PRODUCT_SIZE_RANGE: `${Math.max(1, regions.right.start - regions.left.start - regions.left.length)}-${regions.right.start + regions.right.length - regions.left.start}`,
    PRIMER_EXPLAIN_FLAG: 1,
    ...calculationTags(s.calculation),
  };
}

const checkSettings = s => {
  const bad = [];
  if (!(s.minSize <= s.optSize && s.optSize <= s.maxSize && s.minSize >= 10 && s.maxSize <= 36)) bad.push('size');
  if (!(s.minTm <= s.optTm && s.optTm <= s.maxTm)) bad.push('tm');
  if (!(s.minGc >= 0 && s.minGc <= s.maxGc && s.maxGc <= 100)) bad.push('gc');
  if (!(s.maxN >= 0 && s.ext5 >= 0 && s.ext3 >= 0 && s.zone >= s.maxSize)) bad.push('zone');
  if (!(s.count >= 1 && s.count <= 20)) bad.push('count');
  return bad;
};

// Tm of the border primer and its complementarity with each RP, with the same settings.
async function borderCheck(border, rightPrimers, s){
  const results = [];
  for (const rp of rightPrimers){
    const {tags} = await runPrimer3({
      PRIMER_TASK: 'check_primers',
      SEQUENCE_PRIMER: border,
      SEQUENCE_PRIMER_REVCOMP: rp,
      PRIMER_PICK_ANYWAY: 1,
      PRIMER_MIN_SIZE: 10, PRIMER_MAX_SIZE: 36,
      PRIMER_MIN_TM: 0, PRIMER_OPT_TM: s.optTm, PRIMER_MAX_TM: 100,
      PRIMER_MIN_GC: 0, PRIMER_MAX_GC: 100,
      PRIMER_PRODUCT_SIZE_RANGE: '40-100000',
      ...calculationTags(s.calculation),
    });
    results.push({
      tm: Number(tags.PRIMER_LEFT_0_TM),
      complAny: Number(tags.PRIMER_PAIR_0_COMPL_ANY_TH ?? tags.PRIMER_PAIR_0_COMPL_ANY),
      complEnd: Number(tags.PRIMER_PAIR_0_COMPL_END_TH ?? tags.PRIMER_PAIR_0_COMPL_END),
    });
  }
  return results;
}

// Picks LP/RP. Positions in the result are 0-based indexes of the input template (not the oriented one);
// for each primer, start..end covers the bases it anneals to.
export async function design({template, site, direction, settings = {}, border}){
  const s = {...DEFAULTS, ...settings};
  if (s.matchBorderTm && border?.sequence){
    s.optTm = Math.round(await oligoTm(border.sequence, s.calculation) * 10) / 10;
    s.minTm = Math.min(s.minTm, s.optTm);
    s.maxTm = Math.max(s.maxTm, s.optTm);
  }
  const bad = checkSettings(s);
  if (bad.length) return {error: 'settings', fields: bad};
  if (!(site >= 0 && site < template.length)) return {error: 'site'};
  const regions = designRegions(template.length, site, direction, s);
  if (regions.error) return regions;
  const oriented = direction === 1 ? template : reverseComplement(template);
  const tags = primer3Tags(oriented, regions, s);
  const {tags: out} = await runPrimer3(tags);
  if (out.PRIMER_ERROR) return {error: 'primer3', message: out.PRIMER_ERROR};
  const found = pairs(out);
  const toInput = (from, to) => direction === 1 ? {start: from, end: to} : {start: template.length - 1 - to, end: template.length - 1 - from};
  const o = regions.oriented;
  const checks = border?.sequence ? await borderCheck(border.sequence, found.map(p => p.right.sequence), s) : [];
  const result = found.map((p, i) => {
    const lp = toInput(p.left.position, p.left.position + p.left.length - 1);
    const rp = toInput(p.right.position - p.right.length + 1, p.right.position);
    // From the insertion site to the 5' end of RP, counted as SIGnAL does (RP position − site).
    const rpToSite = p.right.position - o;
    return {
      ...p,
      left: {...p.left, ...lp},
      right: {...p.right, ...rp},
      rpToSite,
      wildType: p.productSize,
      // BP + RP band: from the FST position (N = 0) to an insertion MaxN bases further left (N = MaxN)
      insertion: Number.isFinite(border?.bpos) ? {min: border.bpos + rpToSite, max: border.bpos + rpToSite + s.maxN} : null,
      border: checks[i] || null,
    };
  });
  return {
    pairs: result,
    regions: {
      left: toInput(regions.left.start, regions.left.start + regions.left.length - 1),
      right: toInput(regions.right.start, regions.right.start + regions.right.length - 1),
    },
    explain: {left: out.PRIMER_LEFT_EXPLAIN, right: out.PRIMER_RIGHT_EXPLAIN, pair: out.PRIMER_PAIR_EXPLAIN},
    settings: s,
  };
}

/* ---------- Arabidopsis loci ---------- */
// "AT1G01010" (gene), or a position on a chromosome: "Chr1:12345", "1:12,345", "chr1 12345".
export function parseLocus(text){
  const t = text.trim();
  const gene = t.match(/^(AT[1-5CM]G\d{5})(\.\d+)?$/i);
  if (gene) return {gene: gene[1].toUpperCase()};
  const pos = t.match(/^(?:chr(?:omosome)?\s*)?([1-5]|C|M|Pt|Mt)\s*[:_\s]\s*([\d,]+)$/i);
  if (pos){
    const name = pos[1].toUpperCase();
    return {chromosome: name === 'C' || name === 'PT' ? 'Pt' : name === 'M' || name === 'MT' ? 'Mt' : name, position: Number(pos[2].replaceAll(',', ''))};
  }
  return null;
}

// Ensembl REST API (TAIR10, Araport11 annotation). Positions are 1-based and inclusive.
export const ENSEMBL = 'https://rest.ensembl.org';
export const lookupUrl = gene => `${ENSEMBL}/lookup/id/${gene}?content-type=application/json`;
export const regionUrl = (chromosome, start, end) => `${ENSEMBL}/sequence/region/arabidopsis_thaliana/${chromosome}:${start}..${end}:1?content-type=application/json`;
export const overlapUrl = (chromosome, start, end) => `${ENSEMBL}/overlap/region/arabidopsis_thaliana/${chromosome}:${start}-${end}?feature=gene;feature=transcript;feature=exon;feature=cds;content-type=application/json`;

// Genes from an Ensembl overlap response, each with the exons and CDS of its canonical transcript.
export function geneModels(features){
  const of = (type, parent) => features
    .filter(f => f.feature_type === type && f.Parent === parent)
    .map(({start, end}) => ({start, end}))
    .sort((a, b) => a.start - b.start);
  return features
    .filter(f => f.feature_type === 'gene')
    .map(g => {
      const transcript = features.find(f => f.feature_type === 'transcript' && f.Parent === g.id && f.is_canonical);
      return {
        id: g.id,
        name: g.external_name && g.external_name !== g.id ? g.external_name : '',
        strand: g.strand, start: g.start, end: g.end, biotype: g.biotype,
        transcript: transcript?.id || '',
        exons: transcript ? of('exon', transcript.id) : [],
        cds: transcript ? of('cds', transcript.id) : [],
      };
    })
    .sort((a, b) => a.start - b.start);
}
