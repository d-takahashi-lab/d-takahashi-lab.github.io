import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {designTarget} from '../src/lib/cellfree-specificity.js';
import {encodeReference} from '../src/lib/cellfree-reference.js';
import {parseFasta} from '../src/lib/sequence.js';
import {templateMap, sequenceParts, partColour} from '../src/lib/cellfree-output.js';
import {primerRows, PRIMER_COLUMNS} from '../src/lib/cellfree-output.js';

const file = name => readFileSync(new URL(`./fixtures/cellfree/${name}`, import.meta.url), 'utf8');
const cds = parseFasta(file('AT5G06760.1.cds.fa'))[0].sequence;
const reference = encodeReference(file('reference-fixable.fa'), {name: 'ref'});
const result = designTarget(cds, {id: 'AT5G06760.1', targetId: 'AT5G06760.1', reference});
const results = [result, {id: 'BROKEN1', error: 'unusable-cds'}];

/* ---------- the map ---------- */

test('the map draws one box per part, in order, across the whole width', () => {
  const svg = templateMap(result.template, result.primers);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  // one bar per part, and one swatch per part in the key below
  const bars = svg.match(/<rect [^>]*height="26"/g) || [];
  assert.equal(bars.length, result.template.parts.length);
  const swatches = svg.match(/<rect [^>]*height="9"/g) || [];
  assert.equal(swatches.length, result.template.parts.length);
  // every part is named in a tooltip, with its length
  for (const part of result.template.parts){
    assert.ok(svg.includes(`${part.name}: ${part.sequence.length} nt`), part.name);
  }
  // the primers are drawn as two arrows
  assert.equal((svg.match(/<polygon /g) || []).length, 2);
  assert.match(svg, /1st PCR forward: \d+ nt annealing/);
  assert.match(svg, /1st PCR reverse: \d+ nt annealing/);
  assert.ok(svg.includes(`${result.template.length} bp`));
  // nothing is drawn outside the picture
  const width = Number(svg.match(/width="(\d+)"/)[1]);
  for (const m of svg.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)"/g)){
    assert.ok(Number(m[1]) >= 0 && Number(m[1]) + Number(m[2]) <= width + 0.5);
  }
  for (const m of svg.matchAll(/<text x="([\d.]+)"/g)){
    assert.ok(Number(m[1]) >= 0 && Number(m[1]) <= width, `text at ${m[1]}`);
  }
});

test('the parts of the sequence line up with the template, and keep their colours', () => {
  const parts = sequenceParts(result.template);
  assert.equal(parts.map(p => p.sequence).join(''), result.template.sequence);
  assert.equal(parts[0].from, 1);
  assert.equal(parts[parts.length - 1].to, result.template.length);
  assert.equal(parts.find(p => p.name === 'CDS').colour, partColour('CDS'));
  assert.notEqual(partColour('CDS'), partColour('His6'));
  // a part nobody has a colour for still gets one
  assert.match(partColour('something else'), /^#/);
});

test('a map can be drawn before the 5′ end is known', () => {
  const bare = {...result.template, fivePrimeKnown: false, parts: result.template.parts.slice(1)};
  const svg = templateMap(bare);
  assert.match(svg, /1st PCR product only/);
  assert.equal((svg.match(/<polygon /g) || []).length, 0);
});

/* ---------- tables ---------- */

test('the primer table has two rows per target, with the columns asked for', () => {
  const rows = primerRows(results);
  assert.equal(rows.length, 2, 'the target that failed to read has no primers');
  assert.deepEqual(rows.map(r => r.primerName), ['AT5G06760.1_CFS_F', 'AT5G06760.1_CFS_R']);
  assert.equal(rows[0].sequence, result.forwardPrimer.sequence);
  assert.equal(rows[0].annealing, result.forwardPrimer.annealing);
  assert.equal(rows[0].step, '1st PCR');
  assert.equal(rows[0].product, result.template.length);
  assert.equal(rows[0].status, result.grade);
  assert.match(rows[0].specificity, /no other product|other product/);
  // every column has a label, so the copied table has a header row
  assert.ok(PRIMER_COLUMNS.every(c => c.label));
});

test('the map can be drawn with the parts named in another language', () => {
  const svg = templateMap(result.template, result.primers,
    {label: name => (name === 'CDS' ? 'コード配列' : name), caption: '条件A　1,134 bp'});
  assert.match(svg, /コード配列/);
  assert.match(svg, /条件A/);
  assert.doesNotMatch(svg, /Condition A/);
});
