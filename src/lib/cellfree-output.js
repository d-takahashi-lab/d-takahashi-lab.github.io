/* The picture and the files: the map of the expression template as SVG, and the tables, FASTA
   and order list the Cell-Free Primer Designer writes out. No DOM here, so both can be tested. */

import {VERSION} from './cellfree.js';

/* ---------- the map ---------- */

/* The site is black and grey, so the parts are told apart by how dark they are, not by hue. The order
   below is the order they appear in the template, and no two neighbours share a value. */
const COLOURS = {
  SPU: '#b4b4b4',
  "5' regulatory region (SP6 promoter and E01)": '#8a8a8a',
  'forward tail': '#b4b4b4',
  'start codon': '#555555',
  'added ATG': '#555555',
  CDS: '#111111',
  His6: '#6e6e6e',
  stop: '#555555',
  "short 3'-UTR": '#9e9e9e',
};

export const partColour = name => COLOURS[name] || '#767676';

const escapeXml = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

/* `template` is what expressionTemplate() returns, `primers` what designPrimers() or manualPrimers()
   returns (either may be left out). */
export function templateMap(template, primers = null, {width = 860} = {}){
  const parts = template.parts || [];
  const total = parts.reduce((n, p) => n + p.sequence.length, 0) || 1;
  const left = 10, right = 10;
  const inner = width - left - right;
  const y = 54, height = 26;
  const scale = x => (x / total) * inner;

  const boxes = [];
  let at = 0;
  for (const part of parts){
    const w = scale(part.sequence.length);
    boxes.push({...part, x: left + scale(at), w, length: part.sequence.length});
    at += part.sequence.length;
  }

  const bars = boxes.map(b => `<rect x="${b.x.toFixed(1)}" y="${y}" width="${Math.max(b.w, 0.7).toFixed(1)}"`
    + ` height="${height}" fill="${partColour(b.name)}"><title>${escapeXml(b.name)}: ${b.length} nt</title></rect>`);

  /* Labels: only where there is room, and never off the edge of the picture. A label that would run
     past the left or right edge is anchored to that edge instead of to the middle of its box. */
  const labels = boxes.filter(b => b.w > 42).map(b => {
    const middle = b.x + b.w / 2;
    const room = Math.min(b.name.length * 5.5, 200) / 2;
    const anchor = middle - room < left ? 'start' : middle + room > width - right ? 'end' : 'middle';
    const tx = anchor === 'start' ? left : anchor === 'end' ? width - right : middle;
    return `<text x="${tx.toFixed(1)}" y="${y - 8}" text-anchor="${anchor}" class="part">`
      + `${escapeXml(b.name)}</text>`
      + `<text x="${middle.toFixed(1)}" y="${y + height + 14}" text-anchor="middle" class="size">`
      + `${b.length} nt</text>`;
  });

  // The primers, as arrows under the map: the forward one reading right, the reverse one reading left.
  const arrows = [];
  if (primers?.forward && primers?.reverse){
    const cdsBox = boxes.find(b => b.name === 'CDS');
    if (cdsBox){
      const f = primers.forward.annealingLength, r = primers.reverse.annealingLength;
      const fw = scale(f), rw = scale(r);
      const ay = y + height + 24;
      arrows.push(arrow(cdsBox.x, ay, Math.max(fw, 12), 1, `1st PCR forward: ${f} nt annealing`));
      arrows.push(arrow(cdsBox.x + cdsBox.w - Math.max(rw, 12), ay + 16, Math.max(rw, 12), -1,
        `1st PCR reverse: ${r} nt annealing`));
    }
  }

  const height2 = y + height + (arrows.length ? 52 : 28);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height2}" width="${width}"`
    + ` height="${height2}" role="img" aria-label="Expression template map">`
    + '<style>'
    + '.part{font:500 11px system-ui,sans-serif;fill:#202124}'
    + '.size{font:11px system-ui,sans-serif;fill:#767676}'
    + '.total{font:11px system-ui,sans-serif;fill:#767676}'
    + '</style>'
    + `<text x="${left}" y="20" class="total">${template.condition ? 'Condition ' + template.condition + ' — ' : ''}`
    + `${template.length} bp${template.fivePrimeKnown ? '' : " (1st PCR product only; the 5' end is unknown)"}</text>`
    + bars.join('') + labels.join('') + arrows.join('')
    + '</svg>';
}

function arrow(x, y, w, direction, title){
  const head = 7;
  const points = direction === 1
    ? `${x},${y} ${x + w - head},${y} ${x + w - head},${y - 3} ${x + w},${y + 3} ${x + w - head},${y + 9} ${x + w - head},${y + 6} ${x},${y + 6}`
    : `${x + w},${y} ${x + head},${y} ${x + head},${y - 3} ${x},${y + 3} ${x + head},${y + 9} ${x + head},${y + 6} ${x + w},${y + 6}`;
  return `<polygon points="${points}" fill="#202124"><title>${escapeXml(title)}</title></polygon>`;
}

/* The template written out, with every part marked, for a page that colours them. Returns
   [{name, sequence, colour, from, to}] with 1-based positions. */
export function sequenceParts(template){
  let at = 0;
  return (template.parts || []).map(part => {
    const from = at + 1;
    at += part.sequence.length;
    return {name: part.name, sequence: part.sequence, colour: partColour(part.name), from, to: at};
  });
}

/* ---------- the files ---------- */

/* Files to take away: tables, FASTA and an order list. All plain strings, so they can be tested
   without a browser and written to disk or handed to a Blob alike.

   The Sigma order sheet is a CSV with the columns the order form asks for. The vendor's own template
   file was not available when this was written, so the column names here are the ones from the
   specification; check them against the current template before ordering. */


const quote = value => {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (rows, columns, separator = ',') => [
  columns.map(c => quote(c.label ?? c.key)).join(separator),
  ...rows.map(row => columns.map(c => quote(typeof c.value === 'function' ? c.value(row) : row[c.key]))
    .join(separator)),
].join('\n') + '\n';

export const toTsv = (rows, columns) => toCsv(rows, columns, '\t');

export const toFasta = records => records
  .map(r => `>${r.name}\n${(r.sequence.match(/.{1,60}/g) || []).join('\n')}`)
  .join('\n') + '\n';

/* One row per designed target, for the result table and for CSV/TSV. `results` are what
   designTarget() returns, each with the id it was given. */
export const PRIMER_COLUMNS = [
  {key: 'id', label: 'Gene ID'},
  {key: 'primerName', label: 'Primer name'},
  {key: 'sequence', label: "Primer sequence (5'-3')"},
  {key: 'length', label: 'Full oligo length'},
  {key: 'annealing', label: 'Annealing sequence'},
  {key: 'annealingLength', label: 'Annealing length'},
  {key: 'tm', label: 'Annealing Tm'},
  {key: 'gc', label: 'GC content'},
  {key: 'structure', label: 'Secondary structure score'},
  {key: 'specificity', label: 'Specificity assessment'},
  {key: 'step', label: 'PCR step'},
  {key: 'product', label: 'Expected product size'},
  {key: 'status', label: 'Validation status'},
];

const round = (x, n = 1) => (x === null || x === undefined ? '' : Number(x).toFixed(n));

export function primerRows(results){
  const rows = [];
  for (const r of results){
    if (r.error || !r.forwardPrimer) continue;
    const spec = r.specificity?.evaluated
      ? (r.specificity.specific ? 'no other product found'
        : `${r.specificity.offTarget.length} other product(s)`)
      : 'not evaluated';
    const size = r.template?.length ?? '';
    for (const [which, primer] of [['F', r.forwardPrimer], ['R', r.reversePrimer]]){
      rows.push({
        id: r.id,
        primerName: `${r.id}_CFS_${which}`,
        sequence: primer.sequence,
        length: primer.sequence.length,
        annealing: primer.annealing,
        annealingLength: primer.annealingLength,
        tm: round(primer.tm, 2),
        gc: round(primer.gc, 1),
        // a crude count of paired bases, not a free energy: see complementarity() in cellfree.js
        structure: `self ${primer.self.any}/3' ${primer.self.end}, hairpin ${primer.hairpin}`,
        specificity: spec,
        step: '1st PCR',
        product: size,
        status: r.grade,
      });
    }
  }
  return rows;
}

/* The common primers of the 2nd PCR, listed once however many targets there are. */
export function commonPrimers(system, condition){
  return [
    system.secondPcrPrimers.SPU,
    system.secondPcrPrimers.deSP6E01,
    system.universalReverse[condition],
  ].filter(p => p?.sequence).map(p => ({name: p.name, sequence: p.sequence}));
}

/* The order list. Gene-specific primers for every target, plus the common primers once — and those
   only if they are not already on the shelf. */
export const ORDER_COLUMNS = [
  {key: 'name', label: 'Oligo name'},
  {key: 'sequence', label: "Sequence (5'-3')"},
  {key: 'length', label: 'Length'},
  {key: 'scale', label: 'Synthesis scale'},
  {key: 'purification', label: 'Purification'},
  {key: 'delivery', label: 'Delivery'},
  {key: 'concentration', label: 'Concentration'},
  {key: 'tubes', label: 'Number of tubes'},
  {key: 'modification', label: 'Modification'},
];

export const ORDER_DEFAULTS = {
  scale: '25 nmol',
  purification: 'Cartridge',
  delivery: 'TE solution',
  concentration: '100 µM',
  tubes: 1,
  modification: 'None',
};

export function orderRows(results, {system, condition = 'A', includeCommon = true, ...order} = {}){
  const settings = {...ORDER_DEFAULTS, ...order};
  const rows = [];
  const seen = new Set();
  const add = (name, sequence) => {
    const key = sequence.toUpperCase();
    if (seen.has(key)) return;   // the same oligo is never ordered twice
    seen.add(key);
    rows.push({name, sequence, length: sequence.length, ...settings});
  };
  for (const r of results){
    if (r.error || !r.forwardPrimer || r.grade === 'FAIL') continue;
    add(`${r.id}_CFS_F`, r.forwardPrimer.sequence);
    add(`${r.id}_CFS_R`, r.reversePrimer.sequence);
  }
  if (includeCommon && system) for (const p of commonPrimers(system, condition)) add(p.name, p.sequence);
  return rows;
}

/* Everything about a run, as one file that can be read back later. */
export function projectJson(results, context = {}){
  return JSON.stringify({
    tool: 'Cell-Free Primer Designer',
    version: VERSION,
    created: context.date || new Date().toISOString(),
    warning: "The common reverse primer and the short 3'-UTR have not yet been tested experimentally.",
    conditions: context.conditions || '',
    reference: context.reference || null,
    targets: results.map(r => r.error ? {id: r.id, error: r.error} : {
      id: r.id,
      grade: r.grade,
      region: {mode: r.region.mode, from: r.region.from, to: r.region.to, addedStart: r.region.addedStart},
      protein: r.region.protein,
      forward: r.forwardPrimer && {sequence: r.forwardPrimer.sequence, annealing: r.forwardPrimer.annealing,
        tm: r.forwardPrimer.tm, gc: r.forwardPrimer.gc},
      reverse: r.reversePrimer && {sequence: r.reversePrimer.sequence, annealing: r.reversePrimer.annealing,
        tm: r.reversePrimer.tm, gc: r.reversePrimer.gc},
      template: r.template && {condition: r.template.condition, length: r.template.length,
        sequence: r.template.sequence, fivePrimeKnown: r.template.fivePrimeKnown},
      specificity: r.specificity?.evaluated
        ? {specific: r.specificity.specific, offTarget: r.specificity.offTarget.map(p => ({
          id: p.id, size: p.size, mismatches: p.mismatches, endMismatches: p.endMismatches}))}
        : 'not evaluated',
      reasons: r.primers?.reasons || r.reasons || [],
      advice: r.advice || null,
    }),
  }, null, 1);
}

export const primerFasta = results => toFasta(results.filter(r => r.forwardPrimer).flatMap(r => [
  {name: `${r.id}_CFS_F`, sequence: r.forwardPrimer.sequence},
  {name: `${r.id}_CFS_R`, sequence: r.reversePrimer.sequence},
]));

export const productFasta = results => toFasta(results.filter(r => r.template).map(r => ({
  name: `${r.id}_condition_${r.template.condition}_${r.template.length}bp`,
  sequence: r.template.sequence,
})));

export const proteinFasta = results => toFasta(results.filter(r => r.template?.check?.protein).map(r => ({
  name: `${r.id}_${r.template.check.protein.length}aa`,
  sequence: r.template.check.protein,
})));

export const specificityCsv = (results, separator = ',') => {
  const rows = results.flatMap(r => r.rows || []);
  const columns = [
    {key: 'target', label: 'Target sequence ID'},
    {key: 'reference', label: 'Reference sequence ID'},
    {key: 'forwardPosition', label: 'Forward binding position'},
    {key: 'reversePosition', label: 'Reverse binding position'},
    {key: 'forwardMismatches', label: 'Forward mismatches'},
    {key: 'reverseMismatches', label: 'Reverse mismatches'},
    {key: 'endMismatches', label: "3'-terminal mismatches"},
    {key: 'size', label: 'Predicted amplicon length'},
    {key: 'kind', label: 'On-target / Off-target'},
    {key: 'risk', label: 'Specificity risk'},
  ];
  return toCsv(rows, columns, separator);
};
