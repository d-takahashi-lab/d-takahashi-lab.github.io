/* What the Cell-Free Primer Designer shows of a design: the map of the expression template as SVG,
   and the rows of the primer table. Both are plain values, so they can be tested without a browser. */

/* ---------- the map ---------- */

/* The parts of the template are told apart by hue. Greys alone could not be read: the template is
   mostly CDS, and the parts that matter — the tails, the tag, the codons — are a few tens of bases
   each, too small for a difference in lightness to be seen.

   The sequence that is the gene's own is black; everything the method adds around it is one muted
   ramp running with the template, cool at the 5′ end and warm at the 3′ end. The picture is then a
   dark middle between two coloured ends, and no two neighbours share a colour. The order below is
   the order in the template. */
const COLOURS = {
  SPU: '#3d6b7a',
  "5' regulatory region (SP6 promoter and E01)": '#6f9aa5',
  'forward tail': '#9fb49e',
  'start codon': '#5a5a5a',
  'added ATG': '#5a5a5a',
  CDS: '#222222',
  His6: '#c3a673',
  stop: '#b07a52',
  "short 3'-UTR": '#d8cbb4',
};

export const partColour = name => COLOURS[name] || '#767676';

const escapeXml = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

/* `template` is what expressionTemplate() returns, `primers` what designPrimers() or manualPrimers()
   returns (either may be left out). `label` renames the parts for the drawing, so that a page can
   show them in its own language; the names in the data itself do not change. */
export function templateMap(template, primers = null,
  {width = 860, label = name => name, caption = null} = {}){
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
    + ` height="${height}" fill="${partColour(b.name)}"><title>${escapeXml(label(b.name))}: ${b.length} nt</title></rect>`);

  /* Labels: only where there is room, and never off the edge of the picture. A label that would run
     past the left or right edge is anchored to that edge instead of to the middle of its box. */
  const labels = boxes.filter(b => b.w > 42).map(b => {
    const name = label(b.name);
    const middle = b.x + b.w / 2;
    const room = Math.min(name.length * 5.5, 200) / 2;
    const anchor = middle - room < left ? 'start' : middle + room > width - right ? 'end' : 'middle';
    const tx = anchor === 'start' ? left : anchor === 'end' ? width - right : middle;
    return `<text x="${tx.toFixed(1)}" y="${y - 8}" text-anchor="${anchor}" class="part">`
      + `${escapeXml(name)}</text>`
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

  /* The key. The narrow parts — the codons, the tag — have no room for a label on the picture, so
     every part is named once more below it. It is drawn inside the SVG rather than beside it, so
     that the saved file can be read on its own. */
  const keyTop = y + height + (arrows.length ? 70 : 32);
  const keys = [];
  let kx = left, ky = keyTop, lines = 1;
  for (const b of boxes){
    const name = label(b.name);
    const w = 13 + textWidth(name) + 18;
    if (kx > left && kx + w > width - right){ kx = left; ky += 18; lines++; }
    keys.push(`<rect x="${kx.toFixed(1)}" y="${(ky - 8).toFixed(1)}" width="9" height="9"`
      + ` fill="${partColour(b.name)}"/>`
      + `<text x="${(kx + 13).toFixed(1)}" y="${ky}" class="key">${escapeXml(name)}</text>`);
    kx += w;
  }

  const height2 = keyTop + lines * 18;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height2}" width="${width}"`
    + ` height="${height2}" role="img" aria-label="Expression template map">`
    + '<style>'
    + '.part{font:500 11px system-ui,sans-serif;fill:#202124}'
    + '.size{font:11px system-ui,sans-serif;fill:#767676}'
    + '.total{font:11px system-ui,sans-serif;fill:#767676}'
    + '.key{font:11px system-ui,sans-serif;fill:#404040}'
    + '</style>'
    + `<text x="${left}" y="20" class="total">${escapeXml(caption ?? defaultCaption(template))}</text>`
    + bars.join('') + labels.join('') + arrows.join('') + keys.join('')
    + '</svg>';
}

/* Roughly how wide a name will be at 11 px, so that the key can be laid out without measuring text.
   Letters that take a full square — Japanese, and the full-width marks that come with it — count
   double. A little too wide is harmless; too narrow would overlap. */
const textWidth = name => Array.from(name)
  .reduce((w, c) => w + (/[　-鿿＀-￯]/.test(c) ? 11 : 6), 0);

const defaultCaption = template => (template.condition ? `Condition ${template.condition} — ` : '')
  + `${template.length} bp`
  + (template.fivePrimeKnown ? '' : " (1st PCR product only; the 5' end is unknown)");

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

/* ---------- the table ---------- */

/* The columns of the primer table: what goes on the screen, and what “Copy results” puts on the
   clipboard. */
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
