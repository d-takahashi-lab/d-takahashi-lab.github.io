// Browser side of the T-DNA Primer Designer page: reads the form, fetches Arabidopsis sequences from Ensembl,
// draws the map and the table, copies and saves results. The design itself lives in tdna.js.
// The page language comes from <html lang>.
import {
  BORDER_PRIMERS, DEFAULTS, design, locateFlank, parseFasta, cleanSequence, parseLocus, geneModels,
  lookupUrl, regionUrl, overlapUrl,
} from './tdna.js';
import {PRIMER3_VERSION} from './primer3.js';

const root = document.getElementById('tdna');
const en = document.documentElement.lang === 'en';
const $ = id => document.getElementById('tdna-' + id);
const checked = name => document.querySelector(`input[name=tdna-${name}]:checked`).value;
const num = n => n.toLocaleString('en-US');

const TEXT = en ? {
  fetching: 'Fetching the sequence from Ensembl…',
  designing: 'Designing…',
  noLocus: 'Enter an AGI code (e.g. AT2G33600) or a position on a chromosome (e.g. Chr2:14227984).',
  badLocus: 'Not an AGI code or a chromosome position. Examples: AT2G33600, Chr2:14227984.',
  notFound: id => `${id} was not found in Ensembl Plants.`,
  network: 'Could not reach Ensembl. Check the connection and try again, or paste the sequence as FASTA.',
  noFasta: 'Paste a genomic sequence in FASTA format (or just the sequence).',
  manyFasta: (n, name) => `The FASTA has ${n} sequences; the first (${name || 'no name'}) is used.`,
  dropped: n => `${n} characters that are not bases were ignored.`,
  noFst: 'Paste the flanking sequence (FST), or choose “By position”.',
  noPosition: 'Enter the insertion site.',
  needGeneForFst: 'With an FST, enter the AGI code of the gene (or a position near the insertion) so the region can be fetched.',
  errors: {
    'fst-short': 'The FST is too short (at least 30 bases are needed).',
    'fst-not-found': 'The FST does not match the sequence. Check that the sequence contains the insertion, or give the position instead.',
    site: 'The insertion site lies outside the sequence.',
    short: r => `The sequence is too short: ${r.needLeft ? `${num(r.needLeft)} bp more are needed on the LP side` : ''}${r.needLeft && r.needRight ? ' and ' : ''}${r.needRight ? `${num(r.needRight)} bp more on the RP side` : ''}.`,
    settings: r => `Check the primer conditions (${r.fields.map(f => ({size: 'length', tm: 'Tm', gc: 'GC content', zone: 'zones (pZone must be at least the maximum length)', count: 'number of candidates: 1–20'})[f]).join(', ')}).`,
    primer3: r => `Primer3: ${r.message}`,
    none: 'No primers met the conditions. Try widening the Tm or GC ranges, or changing MaxN, Ext5, Ext3 or pZone.',
  },
  fstFound: r => `FST placed on the ${r.strand === '+' ? 'forward' : 'reverse'} strand (${num(r.aligned)} bases, ${(r.identity * 100).toFixed(1)}% identical)${r.vector ? `; ${r.vector} bases at its start were taken as vector` : ''}.`,
  ambiguous: 'The FST also matches another place in this sequence nearly as well (a repeated region). Check the insertion site.',
  read: (name, length, from, to) => `${name}: ${num(length)} bp${from ? ` (${from}–${to})` : ''}.`,
  head: ['', 'LP (5′→3′)', 'RP (5′→3′)', 'Tm LP / RP (°C)', 'LP + RP', 'Border + RP'],
  copyHead: ['Pair', 'LP (5′→3′)', 'LP length', 'LP Tm (°C)', 'LP GC (%)', 'LP position', 'RP (5′→3′)', 'RP length', 'RP Tm (°C)', 'RP GC (%)', 'RP position', 'LP + RP (bp)', 'Border + RP (bp)', 'Border primer', 'Border primer sequence', 'Border primer Tm (°C)', 'Penalty'],
  bp: 'bp',
  borderNote: (id, tm, opt) => `Tm of ${id}: ${tm.toFixed(1)} °C${opt != null ? ` (optimum Tm for LP and RP set to ${opt.toFixed(1)} °C)` : ''}.`,
  borderTmWarn: n => `In ${n === 1 ? 'one pair' : `${n} pairs`}, RP and the border primer differ in Tm by 5 °C or more.`,
  zones: 'Grey boxes: zones LP and RP are taken from.',
  tdna: 'T-DNA',
  fst: 'FST',
  copied: 'Copied',
  insertion: 'Insertion',
  footer: (v, url, date, s) => `Designed with T-DNA Primer Designer version ${v} (${url}) and Primer3 ${PRIMER3_VERSION} on ${date}. Conditions: length ${s.minSize}–${s.maxSize} nt (opt. ${s.optSize}), Tm ${s.minTm}–${s.maxTm} °C (opt. ${s.optTm}), GC ${s.minGc}–${s.maxGc}%, GC clamp ${s.gcClamp}, MaxN ${s.maxN}, Ext5 ${s.ext5}, Ext3 ${s.ext3}, pZone ${s.zone}, ${s.calculation === 'signal' ? 'Tm as in SIGnAL (Breslauer 1986)' : 'Tm by SantaLucia 1998'}.`,
  source: (name, site, dir) => `Sequence: ${name}. Insertion site: ${site} (FST reading towards ${dir === 1 ? 'higher' : 'lower'} positions).`,
} : {
  fetching: 'Ensemblから配列を取り寄せています…',
  designing: '設計しています…',
  noLocus: 'AGIコード（例：AT2G33600）か染色体上の位置（例：Chr2:14227984）を入れてください。',
  badLocus: 'AGIコードか染色体上の位置として読めません。例：AT2G33600、Chr2:14227984',
  notFound: id => `${id}はEnsembl Plantsに見つかりませんでした。`,
  network: 'Ensemblにつながりませんでした。接続を確かめてもう一度試すか、配列をFASTAで貼り付けてください。',
  noFasta: 'ゲノム配列をFASTA形式（または配列だけ）で貼り付けてください。',
  manyFasta: (n, name) => `FASTAに${n}本の配列があります。最初の配列（${name || '名前なし'}）を使います。`,
  dropped: n => `塩基でない文字を${n}字無視しました。`,
  noFst: 'フランキング配列（FST）を貼り付けるか、「位置で指定」を選んでください。',
  noPosition: '挿入位置を入れてください。',
  needGeneForFst: 'FSTで指定する場合は、領域を取り寄せるために遺伝子のAGIコード（または挿入位置の近くの位置）を入れてください。',
  errors: {
    'fst-short': 'FSTが短すぎます（30塩基以上必要です）。',
    'fst-not-found': 'FSTが配列と一致しません。配列に挿入位置が含まれているか確かめるか、位置で指定してください。',
    site: '挿入位置が配列の外にあります。',
    short: r => `配列が足りません。${r.needLeft ? `LPの側にあと${num(r.needLeft)} bp` : ''}${r.needLeft && r.needRight ? '、' : ''}${r.needRight ? `RPの側にあと${num(r.needRight)} bp` : ''}必要です。`,
    settings: r => `プライマーの条件を確かめてください（${r.fields.map(f => ({size: '長さ', tm: 'Tm', gc: 'GC含量', zone: '範囲（pZoneは最大の長さ以上）', count: '候補の数は1〜20'})[f]).join('、')}）。`,
    primer3: r => `Primer3：${r.message}`,
    none: '条件に合うプライマーが見つかりませんでした。TmやGC含量の範囲を広げるか、MaxN・Ext5・Ext3・pZoneを変えてみてください。',
  },
  fstFound: r => `FSTは${r.strand === '+' ? '順' : '逆'}鎖に一致しました（${num(r.aligned)}塩基、一致率${(r.identity * 100).toFixed(1)}%）。${r.vector ? `先頭の${r.vector}塩基はベクターの配列として除きました。` : ''}`,
  ambiguous: 'FSTはこの配列のほかの場所にもほぼ同じように一致します（繰り返し配列）。挿入位置を確かめてください。',
  read: (name, length, from, to) => `${name}：${num(length)} bp${from ? `（${from}–${to}）` : ''}`,
  head: ['', 'LP (5′→3′)', 'RP (5′→3′)', 'Tm LP / RP (℃)', 'LP + RP', '境界 + RP'],
  copyHead: ['ペア', 'LP (5′→3′)', 'LPの長さ', 'LPのTm (℃)', 'LPのGC (%)', 'LPの位置', 'RP (5′→3′)', 'RPの長さ', 'RPのTm (℃)', 'RPのGC (%)', 'RPの位置', 'LP + RP (bp)', '境界 + RP (bp)', '境界プライマー', '境界プライマーの配列', '境界プライマーのTm (℃)', 'ペナルティ'],
  bp: 'bp',
  borderNote: (id, tm, opt) => `${id}のTm：${tm.toFixed(1)} ℃${opt != null ? `（LP・RPの最適Tmを${opt.toFixed(1)} ℃にしました）` : ''}`,
  borderTmWarn: n => `${n}組で、RPと境界プライマーのTmが5 ℃以上違います。`,
  zones: '灰色の枠：LP・RPを選ぶ範囲',
  tdna: 'T-DNA',
  fst: 'FST',
  copied: 'コピーしました',
  insertion: '挿入位置',
  footer: (v, url, date, s) => `T-DNA Primer Designer バージョン${v}（${url}）とPrimer3 ${PRIMER3_VERSION}で${date}に設計。条件：長さ${s.minSize}–${s.maxSize} nt（最適${s.optSize}）、Tm ${s.minTm}–${s.maxTm} ℃（最適${s.optTm}）、GC ${s.minGc}–${s.maxGc}%、GCクランプ${s.gcClamp}、MaxN ${s.maxN}、Ext5 ${s.ext5}、Ext3 ${s.ext3}、pZone ${s.zone}、${s.calculation === 'signal' ? 'TmはSIGnALと同じ計算（Breslauer 1986）' : 'TmはSantaLucia 1998'}。`,
  source: (name, site, dir) => `配列：${name}。挿入位置：${site}（FSTは位置が${dir === 1 ? '大きくなる' : '小さくなる'}方へ読む）。`,
};

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const escape = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);

/* ---------- Form ---------- */
function updateForm(){
  const ath = checked('source') === 'ath';
  $('ath').hidden = !ath;
  $('fasta-box').hidden = ath;
  const byPosition = checked('site') === 'position';
  $('fst-box').hidden = byPosition;
  $('position-box').hidden = !byPosition;
  $('position-label').textContent = ath
    ? (en ? 'Insertion site (position on the chromosome)' : '挿入位置（染色体上の位置）')
    : (en ? 'Insertion site (position in the sequence, from 1)' : '挿入位置（配列の先頭を1とする位置）');
  const custom = $('border').value === 'custom';
  $('custom-box').hidden = !custom;
  const option = $('border').selectedOptions[0];
  $('border-seq').textContent = custom ? '' : option.dataset.sequence;
  $('opt-tm').disabled = $('match-tm').checked;
}

function borderPrimer(){
  const id = $('border').value;
  const bpos = $('bpos').value === '' ? NaN : Number($('bpos').value);
  if (id === 'custom'){
    const sequence = cleanSequence($('custom').value).sequence;
    return {id: en ? 'Border primer' : '境界プライマー', sequence, bpos};
  }
  const b = BORDER_PRIMERS.find(x => x.id === id);
  return {...b, bpos};
}

function settings(){
  const v = id => Number($(id).value);
  return {
    minSize: v('min-size'), optSize: v('opt-size'), maxSize: v('max-size'),
    minTm: v('min-tm'), optTm: v('opt-tm'), maxTm: v('max-tm'),
    minGc: v('min-gc'), maxGc: v('max-gc'), gcClamp: v('gc-clamp'),
    maxN: v('maxn'), ext5: v('ext5'), ext3: v('ext3'), zone: v('zone'),
    count: v('count'),
    calculation: checked('calculation'),
    matchBorderTm: $('match-tm').checked,
  };
}

function resetConditions(){
  const d = DEFAULTS;
  const set = {'min-size': d.minSize, 'opt-size': d.optSize, 'max-size': d.maxSize, 'min-tm': d.minTm, 'opt-tm': d.optTm, 'max-tm': d.maxTm,
    'min-gc': d.minGc, 'max-gc': d.maxGc, 'gc-clamp': d.gcClamp, maxn: d.maxN, ext5: d.ext5, ext3: d.ext3, zone: d.zone, count: d.count};
  for (const [id, value] of Object.entries(set)) $(id).value = value;
  $('match-tm').checked = true;
  document.querySelector('input[name=tdna-calculation][value=primer3]').checked = true;
  updateForm();
}

/* ---------- Ensembl ---------- */
const cache = new Map();
async function getJson(url){
  if (cache.has(url)) return cache.get(url);
  let response;
  try {
    response = await fetch(url, {headers: {Accept: 'application/json'}});
  } catch {
    throw new Error(TEXT.network);
  }
  if (response.status === 400 || response.status === 404) return null;
  if (!response.ok) throw new Error(TEXT.network);
  const json = await response.json();
  cache.set(url, json);
  return json;
}

// The sequence to design on: {template, name, toLabel(i), fromPosition(p), genes}
async function arabidopsisTemplate(locus, s, position){
  const margin = Math.max(s.maxN + s.ext5 + s.zone, s.ext3 + s.zone) + 500;
  let chromosome, from, to;
  if (locus.gene){
    const gene = await getJson(lookupUrl(locus.gene));
    if (!gene) throw new Error(TEXT.notFound(locus.gene));
    chromosome = gene.seq_region_name;
    if (Number.isFinite(position)){ from = position - margin; to = position + margin; }
    else { from = gene.start - margin; to = gene.end + margin; }
  } else {
    chromosome = locus.chromosome;
    const p = Number.isFinite(position) ? position : locus.position;
    from = p - margin; to = p + margin;
  }
  from = Math.max(1, from);
  const region = await getJson(regionUrl(chromosome, from, to));
  if (!region?.seq) throw new Error(TEXT.notFound(`Chr${chromosome}:${from}-${to}`));
  const template = region.seq.toUpperCase();
  to = from + template.length - 1;
  let genes = [];
  try {
    genes = geneModels(await getJson(overlapUrl(chromosome, from, to)) || []);
  } catch { /* the map is drawn without genes */ }
  return {
    template,
    name: `${locus.gene ? locus.gene + ', ' : ''}Chr${chromosome}:${num(from)}–${num(to)} (TAIR10)`,
    label: i => `Chr${chromosome}:${num(from + i)}`,
    position: i => from + i,
    index: p => p - from,
    genes: genes.map(g => ({...g, start: g.start - from, end: g.end - from,
      exons: g.exons.map(e => ({start: e.start - from, end: e.end - from})),
      cds: g.cds.map(e => ({start: e.start - from, end: e.end - from}))})),
  };
}

/* ---------- Run ---------- */
let last = null, selected = 0, running = false;

async function run(){
  if (running) return;
  running = true;
  $('run').disabled = true;
  $('message').textContent = '';
  $('format').textContent = '';
  const notes = [];
  try {
    const s = settings();
    const border = borderPrimer();
    if (!border.sequence) throw new Error(en ? 'Enter the sequence of the border primer.' : '境界プライマーの配列を入れてください。');
    const byPosition = checked('site') === 'position';
    const position = $('position').value === '' ? NaN : Math.round(Number($('position').value));
    let source, locusPosition = NaN;
    if (checked('source') === 'ath'){
      const text = $('locus').value.trim();
      if (!text && !(byPosition && Number.isFinite(position))) throw new Error(TEXT.noLocus);
      const locus = text ? parseLocus(text) : null;
      if (text && !locus) throw new Error(TEXT.badLocus);
      if (!locus) throw new Error(TEXT.noLocus);
      if (locus.position) locusPosition = locus.position;
      if (byPosition && !Number.isFinite(position) && !locus.position) throw new Error(TEXT.noPosition);
      $('format').textContent = TEXT.fetching;
      source = await arabidopsisTemplate(locus, s, byPosition ? (Number.isFinite(position) ? position : locus.position) : locus.position);
    } else {
      const records = parseFasta($('fasta').value);
      if (!records.length) throw new Error(TEXT.noFasta);
      if (records.length > 1) notes.push(TEXT.manyFasta(records.length, records[0].name));
      const {dropped} = cleanSequence($('fasta').value.split(/\r?\n/).filter(l => !l.startsWith('>')).join(''));
      if (dropped) notes.push(TEXT.dropped(dropped));
      const template = records[0].sequence;
      source = {
        template, name: records[0].name || 'FASTA',
        label: i => num(i + 1), position: i => i + 1, index: p => p - 1, genes: [],
      };
    }
    let site, direction, fst = null;
    if (byPosition){
      const p = Number.isFinite(position) ? position : locusPosition;
      if (!Number.isFinite(p)) throw new Error(TEXT.noPosition);
      site = source.index(p);
      direction = Number($('direction').value);
    } else {
      const text = $('fst').value;
      if (!cleanSequence(text).sequence) throw new Error(TEXT.noFst);
      fst = locateFlank(source.template, text);
      if (fst.error) throw new Error(TEXT.errors[fst.error]);
      site = fst.site;
      direction = fst.direction;
      notes.push(TEXT.fstFound(fst));
      if (fst.ambiguous) notes.push(TEXT.ambiguous);
    }
    $('format').textContent = TEXT.designing;
    const result = await design({template: source.template, site, direction, settings: s, border});
    if (result.error){
      const e = TEXT.errors[result.error];
      throw new Error(typeof e === 'function' ? e(result) : e);
    }
    if (!result.pairs.length){
      const ex = result.explain;
      throw new Error(TEXT.errors.none + `\nLP: ${ex.left || ''}\nRP: ${ex.right || ''}`);
    }
    last = {source, site, direction, fst, border, result, settings: result.settings};
    selected = 0;
    $('format').textContent = [TEXT.read(source.name, source.template.length), ...notes].join(' ');
    render();
  } catch (e){
    $('format').textContent = notes.join(' ');
    $('message').textContent = e.message;
  } finally {
    running = false;
    $('run').disabled = false;
  }
}

/* ---------- Results ---------- */
const bandText = p => p.insertion ? `${num(p.insertion.min)}–${num(p.insertion.max)}` : '—';
const span = (source, x) => `${source.label(x.start)}–${num(source.position(x.end))}`;

function render(){
  const {result, border, source, settings: s} = last;
  const tm = result.pairs[0].border?.tm;
  const rows = result.pairs.map((p, i) => `<tr class="${i === selected ? 'is-selected' : ''}" data-pair="${i}" tabindex="0">
    <th>${i + 1}</th>
    <td class="cs-left pd-mono">${p.left.sequence}<span class="pd-pos">${span(source, p.left)} · ${p.left.length} nt</span></td>
    <td class="cs-left pd-mono">${p.right.sequence}<span class="pd-pos">${span(source, p.right)} · ${p.right.length} nt</span></td>
    <td>${p.left.tm.toFixed(1)} / ${p.right.tm.toFixed(1)}</td>
    <td class="tool-lt">${num(p.wildType)}</td>
    <td class="tool-lt">${bandText(p)}</td>
  </tr>`).join('');
  $('table').innerHTML = `<table class="pd-table"><thead><tr>${TEXT.head.map((h, i) => `<th${i === 1 || i === 2 ? ' class="cs-left"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
  $('table').querySelectorAll('tr[data-pair]').forEach(tr => {
    const pick = () => { selected = Number(tr.dataset.pair); render(); };
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); pick(); } });
  });
  const notes = [];
  if (Number.isFinite(tm)) notes.push(TEXT.borderNote(border.id, tm, s.matchBorderTm ? s.optTm : null));
  const far = result.pairs.filter(p => p.border && Math.abs(p.border.tm - p.right.tm) >= 5).length;
  if (far) notes.push(TEXT.borderTmWarn(far));
  notes.push(TEXT.zones);
  $('note').textContent = notes.join(' ');
  $('note').hidden = false;
  $('map').innerHTML = mapSvg();
  $('copy').disabled = false;
  $('svg').disabled = false;
}

/* ---------- Map ---------- */
const FONT = 'Arial, Hiragino Kaku Gothic ProN, Yu Gothic, sans-serif';
const INK = '#171717', MUTED = '#626262', ZONE = '#ececea', ACCENT = '#b5452a';

function niceLength(bp){
  const target = bp / 5;
  const steps = [50, 100, 200, 250, 500, 1000, 2000, 5000];
  return steps.reduce((a, b) => Math.abs(b - target) < Math.abs(a - target) ? b : a);
}

function mapSvg(){
  const {source, site, direction, border, result} = last;
  const p = result.pairs[selected];
  const R = result.regions;
  const lo = Math.min(R.left.start, R.right.start, site) - 120;
  const hi = Math.max(R.left.end, R.right.end, site) + 120;
  const W = 760, L = 30, Rx = 730;
  const x = i => L + (i - lo) / (hi - lo) * (Rx - L);
  const genes = source.genes.filter(g => g.end >= lo && g.start <= hi);
  const top = genes.length ? 70 : 24;
  const lineY = top + 46;
  const H = lineY + 150;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}" font-size="12" role="img" aria-label="${escape(en ? 'Primer map' : 'プライマーの位置')}">`;
  s += `<rect width="${W}" height="${H}" fill="#fff"/>`;
  // genes
  genes.forEach((g, k) => {
    const a = Math.max(g.start, lo), b = Math.min(g.end, hi), y = 34;
    s += `<line x1="${x(a)}" y1="${y}" x2="${x(b)}" y2="${y}" stroke="${MUTED}" stroke-width="1"/>`;
    g.exons.forEach(e => {
      if (e.end < lo || e.start > hi) return;
      s += `<rect x="${x(Math.max(e.start, lo))}" y="${y - 4}" width="${Math.max(1, x(Math.min(e.end, hi) + 1) - x(Math.max(e.start, lo)))}" height="8" fill="#fff" stroke="${MUTED}"/>`;
    });
    g.cds.forEach(e => {
      if (e.end < lo || e.start > hi) return;
      s += `<rect x="${x(Math.max(e.start, lo))}" y="${y - 6}" width="${Math.max(1, x(Math.min(e.end, hi) + 1) - x(Math.max(e.start, lo)))}" height="12" fill="${MUTED}"/>`;
    });
    const label = `${g.id}${g.name ? ' ' + g.name : ''} ${g.strand === 1 ? '→' : '←'}`;
    // neighbouring genes take turns above and below the line, so their names do not overlap
    s += `<text x="${Math.min(Math.max(x(a), L), Rx - 160)}" y="${k % 2 ? y + 22 : y - 12}" fill="${MUTED}">${escape(label)}</text>`;
  });
  // zones and the genome
  [R.left, R.right].forEach(z => {
    s += `<rect x="${x(z.start)}" y="${lineY - 9}" width="${x(z.end + 1) - x(z.start)}" height="18" fill="${ZONE}"/>`;
  });
  s += `<line x1="${L}" y1="${lineY}" x2="${Rx}" y2="${lineY}" stroke="${INK}" stroke-width="1.5"/>`;
  // ends of the window
  s += `<text x="${L}" y="${lineY + 26}" fill="${MUTED}" font-size="11">${escape(source.label(Math.max(0, lo)))}</text>`;
  s += `<text x="${Rx}" y="${lineY + 26}" fill="${MUTED}" font-size="11" text-anchor="end">${escape(source.label(Math.min(source.template.length - 1, hi)))}</text>`;
  // primers: arrows pointing 5'→3'
  const arrow = (from, to, y, color, label, below) => {
    const right = to >= from;
    // at least 18 px long, so a 20-nt primer stays visible on a map of a few kb
    let [a, b] = right ? [x(from), x(to + 1)] : [x(to), x(from + 1)];
    if (b - a < 18){ const c = (a + b) / 2; a = c - 9; b = c + 9; }
    const x2 = b;
    const head = right ? `${x2},${y} ${x2 - 7},${y - 4} ${x2 - 7},${y + 4}` : '';
    if (right) b -= 6;
    let out = `<line x1="${a}" y1="${y}" x2="${b}" y2="${y}" stroke="${color}" stroke-width="3"/>`;
    out += right ? `<polygon points="${head}" fill="${color}"/>` : `<polygon points="${a},${y} ${a + 7},${y - 4} ${a + 7},${y + 4}" fill="${color}"/>`;
    out += `<text x="${(a + b) / 2}" y="${below ? y + 16 : y - 8}" text-anchor="middle" fill="${color}" font-weight="700">${escape(label)}</text>`;
    return out;
  };
  // LP points towards the insertion: in input coordinates it reads right when the FST reads right
  const lpRight = direction === 1;
  s += lpRight ? arrow(p.left.start, p.left.end, lineY - 18, INK, 'LP') : arrow(p.left.end, p.left.start, lineY - 18, INK, 'LP');
  s += lpRight ? arrow(p.right.end, p.right.start, lineY - 18, INK, 'RP') : arrow(p.right.start, p.right.end, lineY - 18, INK, 'RP');
  // insertion and the border primer
  const xs = x(site + (direction === 1 ? 0 : 1));
  s += `<polygon points="${xs},${lineY - 2} ${xs - 7},${lineY - 14} ${xs + 7},${lineY - 14}" fill="${ACCENT}"/>`;
  s += `<text x="${xs}" y="${lineY - 34}" text-anchor="middle" fill="${ACCENT}" font-weight="700">${TEXT.tdna}</text>`;
  const bpLen = 40 * (direction === 1 ? 1 : -1);
  const by = lineY + 44;
  s += `<line x1="${xs - bpLen * 0.8}" y1="${by}" x2="${xs + bpLen}" y2="${by}" stroke="${ACCENT}" stroke-width="3"/>`;
  s += direction === 1
    ? `<polygon points="${xs + bpLen + 7},${by} ${xs + bpLen},${by - 4} ${xs + bpLen},${by + 4}" fill="${ACCENT}"/>`
    : `<polygon points="${xs + bpLen - 7},${by} ${xs + bpLen},${by - 4} ${xs + bpLen},${by + 4}" fill="${ACCENT}"/>`;
  s += `<text x="${xs + bpLen / 2}" y="${by + 16}" text-anchor="middle" fill="${ACCENT}" font-weight="700">${escape(border.id)}</text>`;
  // bands
  const band = (a, b, y, label) => {
    const [x1, x2] = [Math.min(a, b), Math.max(a, b)];
    return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${MUTED}"/><line x1="${x1}" y1="${y - 4}" x2="${x1}" y2="${y + 4}" stroke="${MUTED}"/><line x1="${x2}" y1="${y - 4}" x2="${x2}" y2="${y + 4}" stroke="${MUTED}"/>`
      + `<text x="${(x1 + x2) / 2}" y="${y - 6}" text-anchor="middle" fill="${INK}">${escape(label)}</text>`;
  };
  const lpOuter = direction === 1 ? x(p.left.start) : x(p.left.end + 1);
  const rpOuter = direction === 1 ? x(p.right.end + 1) : x(p.right.start);
  s += band(lpOuter, rpOuter, lineY + 88, `LP + RP ${num(p.wildType)} ${TEXT.bp}`);
  if (p.insertion) s += band(xs, rpOuter, lineY + 128, `${border.id} + RP ${bandText(p)} ${TEXT.bp}`);
  // scale bar
  const bar = niceLength(hi - lo);
  const bx = Rx - (x(lo + bar) - x(lo));
  s += `<line x1="${bx}" y1="${H - 10}" x2="${Rx}" y2="${H - 10}" stroke="${INK}"/><text x="${Rx}" y="${H - 16}" text-anchor="end" fill="${MUTED}" font-size="11">${num(bar)} bp</text>`;
  return s + '</svg>';
}

/* ---------- Copy and save ---------- */
async function copyText(text, button){
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  }
  const label = button.textContent;
  button.textContent = TEXT.copied;
  setTimeout(() => { button.textContent = label; }, 1200);
}

$('copy').onclick = () => {
  const {result, border, source, site, direction, settings: s} = last;
  const lines = [TEXT.copyHead.join('\t')];
  result.pairs.forEach((p, i) => lines.push([
    i + 1, p.left.sequence, p.left.length, p.left.tm.toFixed(2), p.left.gc.toFixed(1), span(source, p.left),
    p.right.sequence, p.right.length, p.right.tm.toFixed(2), p.right.gc.toFixed(1), span(source, p.right),
    p.wildType, bandText(p), border.id, border.sequence, p.border ? p.border.tm.toFixed(2) : '', p.penalty.toFixed(3),
  ].join('\t')));
  lines.push('', TEXT.source(source.name, source.label(site), direction), TEXT.footer(root.dataset.version, root.dataset.url, today(), s));
  copyText(lines.join('\n'), $('copy'));
};

$('svg').onclick = () => {
  const blob = new Blob([mapSvg()], {type: 'image/svg+xml'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'T-DNA-primers.svg';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/* ---------- Citation ---------- */
document.querySelectorAll('[data-today]').forEach(el => { el.textContent = today(); });
document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', () => {
  copyText(document.getElementById(button.dataset.copy).textContent.trim(), button);
}));

/* ---------- Controls ---------- */
function setBorderDefaults(){
  const option = $('border').selectedOptions[0];
  $('bpos').value = $('border').value === 'custom' ? '' : option.dataset.bpos;
  updateForm();
}
document.querySelectorAll('input[name=tdna-source], input[name=tdna-site]').forEach(el => el.addEventListener('change', updateForm));
$('border').addEventListener('change', setBorderDefaults);
$('match-tm').addEventListener('change', updateForm);
$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  if (file) $('fasta').value = await file.text();
  $('file').value = '';
});
$('reset').onclick = resetConditions;
$('run').onclick = run;
$('sample').onclick = () => {
  document.querySelector('input[name=tdna-source][value=ath]').checked = true;
  document.querySelector('input[name=tdna-site][value=position]').checked = true;
  $('locus').value = 'AT2G33600';
  $('position').value = 14227984;
  $('direction').value = '-1';
  $('border').value = 'LBb1.3';
  setBorderDefaults();
  run();
};
$('clear').onclick = () => {
  ['locus', 'fasta', 'fst', 'position', 'custom'].forEach(id => { $(id).value = ''; });
  last = null;
  $('map').innerHTML = `<p class="tool-empty pd-empty">${en ? 'Enter a sequence and the insertion site, then press “Design” to see where the primers lie.' : '配列と挿入位置を入れて「設計する」を押すと、ここにプライマーの位置が表示されます。'}</p>`;
  $('table').innerHTML = '';
  $('note').hidden = true;
  $('format').textContent = '';
  $('message').textContent = '';
  $('copy').disabled = true;
  $('svg').disabled = true;
};
$('locus').addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
setBorderDefaults();
