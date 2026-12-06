import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {designTarget} from '../src/lib/cellfree-specificity.js';
import {encodeReference} from '../src/lib/cellfree-reference.js';
import {WHEAT_GERM_SPLIT_PCR} from '../src/lib/cellfree.js';
import {parseFasta} from '../src/lib/sequence.js';
import {templateMap, sequenceParts, partColour} from '../src/lib/cellfree-output.js';
import {
  toCsv, toTsv, toFasta, primerRows, PRIMER_COLUMNS, orderRows, ORDER_COLUMNS, ORDER_DEFAULTS,
  commonPrimers, projectJson, primerFasta, productFasta, proteinFasta, specificityCsv,
} from '../src/lib/cellfree-output.js';

const file = name => readFileSync(new URL(`./fixtures/cellfree/${name}`, import.meta.url), 'utf8');
const cds = parseFasta(file('AT5G06760.1.cds.fa'))[0].sequence;
const reference = encodeReference(file('reference-fixable.fa'), {name: 'ref'});
const system = WHEAT_GERM_SPLIT_PCR;
const result = designTarget(cds, {id: 'AT5G06760.1', targetId: 'AT5G06760.1', reference});
const results = [result, {id: 'BROKEN1', error: 'unusable-cds'}];

/* ---------- the map ---------- */

test('the map draws one box per part, in order, across the whole width', () => {
  const svg = templateMap(result.template, result.primers);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  const boxes = svg.match(/<rect /g) || [];
  assert.equal(boxes.length, result.template.parts.length);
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
  for (const m of svg.matchAll(/<rect x="([\d.]+)" y="\d+" width="([\d.]+)"/g)){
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

test('a CSV quotes what needs quoting, and a TSV uses tabs', () => {
  const rows = [{a: 'plain', b: 'has,comma'}, {a: 'has "quotes"', b: 'two\nlines'}];
  const columns = [{key: 'a', label: 'A'}, {key: 'b', label: 'B'}];
  const csv = toCsv(rows, columns);
  assert.equal(csv.split('\n')[0], 'A,B');
  assert.ok(csv.includes('"has,comma"'));
  assert.ok(csv.includes('"has ""quotes"""'));
  assert.ok(toTsv(rows, columns).split('\n')[0].includes('\t'));
  // a computed column
  assert.ok(toCsv(rows, [{label: 'n', value: r => r.a.length}]).includes('5'));
});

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
  const csv = toCsv(rows, PRIMER_COLUMNS);
  assert.equal(csv.split('\n')[0].split(',').length, PRIMER_COLUMNS.length);
  assert.ok(csv.includes('Annealing Tm'));
});

test('the specificity table has a row per product, with the risk', () => {
  const csv = specificityCsv([result]);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, result.specificity.products.length + 1);
  assert.ok(lines[0].includes("3'-terminal mismatches"));
  assert.ok(lines.slice(1).some(l => l.includes('on-target')));
});

/* ---------- the order list ---------- */

test('the order list carries the usual conditions and never repeats an oligo', () => {
  const rows = orderRows([result, result], {system, condition: 'B'});
  const names = rows.map(r => r.name);
  assert.deepEqual(names.slice(0, 2), ['AT5G06760.1_CFS_F', 'AT5G06760.1_CFS_R']);
  assert.equal(new Set(rows.map(r => r.sequence)).size, rows.length, 'no oligo twice');
  // the common primers are there once
  for (const p of commonPrimers(system, 'B')) assert.ok(names.includes(p.name), p.name);
  assert.equal(names.filter(n => n === 'SPU').length, 1);
  assert.equal(rows[0].scale, ORDER_DEFAULTS.scale);
  assert.equal(rows[0].purification, 'Cartridge');
  assert.equal(rows[0].concentration, '100 µM');
  assert.equal(rows[0].length, result.forwardPrimer.sequence.length);
  // the conditions can be changed
  assert.equal(orderRows([result], {system, scale: '100 nmol'})[0].scale, '100 nmol');
  // and the common primers left out when they are already on the shelf
  const without = orderRows([result], {system, includeCommon: false});
  assert.equal(without.length, 2);
  assert.equal(toCsv(without, ORDER_COLUMNS).split('\n')[0].split(',').length, ORDER_COLUMNS.length);
});

test('a target that failed is left out of the order list', () => {
  const failed = {...result, grade: 'FAIL'};
  assert.equal(orderRows([failed], {system, includeCommon: false}).length, 0);
  assert.equal(orderRows(results, {system, includeCommon: false}).length, 2);
});

test('condition A and condition B order different universal primers', () => {
  const a = orderRows([result], {system, condition: 'A'}).map(r => r.name);
  const b = orderRows([result], {system, condition: 'B'}).map(r => r.name);
  assert.ok(a.includes('CFS_Universal_R_A') && !a.includes('CFS_Universal_R_B'));
  assert.ok(b.includes('CFS_Universal_R_B') && !b.includes('CFS_Universal_R_A'));
});

/* ---------- FASTA and the project file ---------- */

test('FASTA is written 60 bases to the line, with useful names', () => {
  assert.equal(toFasta([{name: 'x', sequence: 'A'.repeat(130)}]).split('\n').length, 1 + 3 + 1);
  const primers = primerFasta([result]);
  assert.ok(primers.startsWith('>AT5G06760.1_CFS_F\n'));
  assert.ok(productFasta([result]).includes(`_condition_A_${result.template.length}bp`));
  assert.ok(proteinFasta([result]).includes(`_${result.template.check.protein.length}aa`));
  assert.ok(proteinFasta([result]).includes('HHHHHH'));
});

test('the project file records what was done, including the warning', () => {
  const json = JSON.parse(projectJson(results, {date: '2026-12-06T00:00:00Z', conditions: 'x',
    reference: {name: 'ref', sequences: 3}}));
  assert.equal(json.tool, 'Cell-Free Primer Designer');
  assert.match(json.warning, /not yet been tested/);
  assert.equal(json.created, '2026-12-06T00:00:00Z');
  assert.equal(json.reference.name, 'ref');
  assert.equal(json.targets.length, 2);
  assert.equal(json.targets[0].id, 'AT5G06760.1');
  assert.equal(json.targets[0].forward.sequence, result.forwardPrimer.sequence);
  assert.equal(json.targets[0].template.sequence, result.template.sequence);
  assert.equal(json.targets[1].error, 'unusable-cds');
  // without a reference the file says so rather than claiming specificity
  const noRef = JSON.parse(projectJson([designTarget(cds, {id: 'x'})]));
  assert.equal(noRef.targets[0].specificity, 'not evaluated');
});
