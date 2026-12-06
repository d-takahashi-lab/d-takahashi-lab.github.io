/* Browser side of the Cell-Free Primer Designer: reads the form, designs the primers of the 1st PCR,
   checks what else they would amplify, draws the expression template and writes the files out. The
   design itself is in cellfree.js, the search in cellfree-reference.js / cellfree-specificity.js and
   the pictures and files in cellfree-output.js. The page language comes from <html lang>. */

import {inspectCds, WHEAT_GERM_SPLIT_PCR, VERSION, PREFERRED, EXTENDED, DEFAULTS} from './cellfree.js';
import {parseFasta, fastaId} from './sequence.js';
import {referenceBuilder, packReference, unpackReference, SEARCH_DEFAULTS} from './cellfree-reference.js';
import {CDNA_FILES} from './ensembl.js';
import {designTarget} from './cellfree-specificity.js';
import {
  templateMap, sequenceParts, toCsv, primerRows, PRIMER_COLUMNS, orderRows, ORDER_COLUMNS,
  projectJson, primerFasta, productFasta, proteinFasta, specificityCsv,
} from './cellfree-output.js';
import {tmConditions} from './tm.js';

const root = document.getElementById('cellfree');
const en = document.documentElement.lang === 'en';
const $ = id => document.getElementById('cf-' + id);
const num = n => Number(n).toLocaleString('en-US');
const escape = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

const TEXT = en ? {
  nothingRead: 'Nothing read yet.',
  read: n => `${num(n)} sequence(s) read.`,
  firstFifty: n => `${num(n)} sequences; the first 50 are shown.`,
  noTargets: 'Enter at least one coding sequence.',
  working: (i, n, id) => `${i} / ${n} — ${id}`,
  stopped: 'Stopped.',
  noReference: 'The specificity of the primers will not be checked.',
  notLoaded: 'No reference loaded yet. Specificity will not be evaluated until one is.',
  fetching: 'Fetching the sequences from Ensembl Plants…',
  fetchingPart: fraction => `Fetching the sequences from Ensembl Plants… ${Math.round(fraction * 100)}%`,
  refSaved: 'It is kept in this browser, so it need not be fetched again.',
  refNotSaved: 'It could not be kept in this browser, so it will have to be loaded again next time.',
  refFailed: 'The reference could not be read.',
  reading: (seqs, bases) => `Reading… ${num(seqs)} sequences, ${num(bases)} bases`,
  loaded: (name, seqs, bases) =>
    `${name}: ${num(seqs)} sequences, ${num(bases)} bases. Cross-amplification will be checked against this.`,
  notChecked: 'specificity not evaluated',
  checkedAgainst: name => `checked against ${name}`,
  columns: ['ID', 'Result', 'Tm F/R', 'Expressed', 'Template', 'Other products', 'Notes'],
  targetColumns: ['ID', 'CDS', 'Protein', 'GC', 'Start / stop', ''],
  primerHead: ['', 'Sequence (5′→3′)', 'Full', 'Annealing part', 'Length', 'Tm', 'GC', 'Structure score'],
  forward: 'Forward', reverse: 'Reverse', secondPcr: 'Common primers of the 2nd PCR',
  primers: 'Primers', checks: 'Checks', specificity: 'Specificity',
  templateOf: (condition, bp) => `Expression template (condition ${condition}, ${num(bp)} bp)`,
  ok: (protein, aa) => `The template reads as it should: ${protein}… + His₆ + stop (${aa} aa in all).`,
  problems: list => `Problems: ${list}`,
  differs: 'Conditions A and B would not give the same protein.',
  notEvaluated: 'Specificity not evaluated: no reference was supplied.',
  advice: 'No length of primer keeps this region to itself in the reference given. The ends of the '
    + 'region cannot be moved, so consider a pre-PCR to enrich the template, or synthetic DNA.',
  specific: 'Nothing else in the reference is amplified.',
  notSpecific: n => `${n} other sequence(s) in the reference would be amplified.`,
  searched: s => `${num(s.sequences)} sequences searched; at most ${s.settings.maxMismatches} mismatches `
    + `per primer and ${s.settings.maxEndMismatches} within the last ${s.settings.endWindow} bases; `
    + `products of ${num(s.settings.minProduct)}–${num(s.settings.maxProduct)} bp.`,
  truncated: 'Only the first products found are listed.',
  noProduct: 'No product at all, not even on the intended sequence.',
  specHead: ['Reference', '', 'Forward', 'Reverse', 'Mismatches F/R', '3′ end', 'Product'],
  onTarget: 'on target', offTarget: 'off target',
  primerLabel: 'primer', referenceLabel: 'reference',
  files: ['Primer table (CSV)', 'Specificity (CSV)', 'Primers (FASTA)', 'PCR products (FASTA)',
    'Proteins (FASTA)', 'Order list (CSV)', 'Project (JSON)'],
  copies: ['Copy the template', 'Copy both primers', 'Copy the protein'],
  copied: 'Copied',
  and: ', ',
  specTitle: id => `What the primers for ${id} would amplify`,
  footer: (v, url, date, condition, conditions, ref) =>
    `Designed with Cell-Free Primer Designer version ${v} (${url}) on ${date}. Template: condition ${condition}. `
    + `Melting temperatures: ${conditions}. `
    + (ref ? `Cross-amplification checked against ${ref.name} (${num(ref.entries.length)} sequences). `
      : 'Cross-amplification not checked. ')
    + 'The common reverse primer and the short 3′-UTR of condition B have not yet been tested at the bench.',
  empty: 'Enter a coding sequence, then press “Design” to see how the expression template is put together.',
} : {
  nothingRead: 'まだ何も読み込まれていません。',
  read: n => `${num(n)}本の配列を読み込みました。`,
  firstFifty: n => `${num(n)}本のうち、最初の50本を表示しています。`,
  noTargets: 'コード配列（CDS）を1本以上入れてください。',
  working: (i, n, id) => `${i} / ${n} — ${id}`,
  stopped: '中止しました。',
  noReference: 'プライマーの特異性は調べません。',
  notLoaded: 'まだ参照配列がありません。読み込むまで特異性は調べません。',
  fetching: 'Ensembl Plantsから配列を取り寄せています…',
  fetchingPart: fraction => `Ensembl Plantsから配列を取り寄せています… ${Math.round(fraction * 100)}%`,
  refSaved: 'このブラウザに保存したので、次回からは取り寄せ直す必要はありません。',
  refNotSaved: 'このブラウザに保存できなかったため、次回も読み込みが必要です。',
  refFailed: '参照配列を読み込めませんでした。',
  reading: (seqs, bases) => `読み込み中… ${num(seqs)}本、${num(bases)}塩基`,
  loaded: (name, seqs, bases) =>
    `${name}：${num(seqs)}本、${num(bases)}塩基。この配列に対して交差増幅を調べます。`,
  notChecked: '特異性は調べていません',
  checkedAgainst: name => `${name}に対して確認`,
  columns: ['ID', '判定', 'Tm F/R', '発現する領域', '鋳型', 'ほかに増える配列', '備考'],
  targetColumns: ['ID', 'CDS', 'タンパク質', 'GC', '開始 / 終止', ''],
  primerHead: ['', '配列 (5′→3′)', '全長', '結合する部分', '長さ', 'Tm', 'GC', '構造スコア'],
  forward: 'フォワード', reverse: 'リバース', secondPcr: '2nd PCRの共通プライマー',
  primers: 'プライマー', checks: '確認', specificity: '特異性',
  templateOf: (condition, bp) => `発現鋳型（条件${condition}、${num(bp)} bp）`,
  ok: (protein, aa) => `鋳型は意図どおりに読まれます：${protein}… + His₆ + 終止コドン（全${aa}アミノ酸）。`,
  problems: list => `問題：${list}`,
  differs: '条件Aと条件Bで、できるタンパク質が一致しません。',
  notEvaluated: '参照配列がないため、特異性は調べていません。',
  advice: 'プライマーの長さを変えても、この領域だけを増やすことはできませんでした。領域の両端は動かせないため、'
    + 'Pre-PCRで鋳型を濃縮するか、合成DNAを使うことを検討してください。',
  specific: '参照配列の中で、ほかに増える配列はありません。',
  notSpecific: n => `参照配列の中に、ほかに増えてしまう配列が${n}本あります。`,
  searched: s => `${num(s.sequences)}本を探索。プライマー1本あたりミスマッチ${s.settings.maxMismatches}個まで`
    + `（うち3′末端${s.settings.endWindow}塩基には${s.settings.maxEndMismatches}個まで）、`
    + `産物の長さ${num(s.settings.minProduct)}–${num(s.settings.maxProduct)} bp。`,
  truncated: '見つかった産物のうち、最初の分だけを表示しています。',
  noProduct: '目的の配列も含め、産物が1つも見つかりませんでした。',
  specHead: ['参照配列', '', 'フォワード', 'リバース', 'ミスマッチ F/R', '3′末端', '産物'],
  onTarget: '目的', offTarget: '目的外',
  primerLabel: 'プライマー', referenceLabel: '参照配列',
  files: ['プライマーの表（CSV）', '特異性（CSV）', 'プライマー（FASTA）', 'PCR産物（FASTA）',
    'タンパク質（FASTA）', '発注リスト（CSV）', '設計の記録（JSON）'],
  copies: ['鋳型をコピー', 'プライマー2本をコピー', 'タンパク質をコピー'],
  copied: 'コピーしました',
  and: '、',
  specTitle: id => `${id}のプライマーが増やしうる配列`,
  footer: (v, url, date, condition, conditions, ref) =>
    `Cell-Free Primer Designer バージョン${v}（${url}）で${date}に設計。鋳型は条件${condition}。`
    + `Tmの計算条件：${conditions}。`
    + (ref ? `交差増幅は${ref.name}（${num(ref.entries.length)}本）に対して確認。`
      : '交差増幅は確認していない。')
    + '共通リバースプライマーと条件Bの短い3′-UTRは、実験ではまだ検証していない。',
  empty: 'コード配列（CDS）を入れて「設計する」を押すと、ここに発現鋳型の組み立てが表示されます。',
};

const REASONS = en ? {
  length: 'length', tm: 'Tm', 'tm-difference': 'Tm difference', gc: 'GC content',
  run: 'same base in a row', 'self-complementarity': 'self-complementarity',
  "3'-end-complementarity": "3′ end complementarity", hairpin: 'hairpin',
  'oligo-length': 'full oligo length', 'extended-range': 'extended range used',
  'cross-amplification': 'amplifies something else',
} : {
  length: '長さ', tm: 'Tm', 'tm-difference': 'TmのF/R差', gc: 'GC含量',
  run: '同じ塩基の連続', 'self-complementarity': '自己相補性',
  "3'-end-complementarity": '3′末端の相補性', hairpin: 'ヘアピン',
  'oligo-length': 'オリゴ全長', 'extended-range': '拡張条件で設計',
  'cross-amplification': 'ほかの配列も増える',
};
const reason = r => {
  const [name, side] = String(r).split(':');
  const word = REASONS[name] || name;
  return side ? `${word} (${side === 'forward' ? TEXT.forward : TEXT.reverse})` : word;
};

const system = WHEAT_GERM_SPLIT_PCR;
let reference = null;
let results = [];
let selected = 0;
let running = false, stopped = false;

/* ---------- reading the targets ---------- */

function targets(){
  const text = $('targets').value.trim();
  if (!text) return [];
  return parseFasta(text).map((r, i) => ({
    id: fastaId(r.name) || `target_${i + 1}`,
    description: r.name,
    sequence: r.sequence,
    info: inspectCds(r.sequence),
  }));
}

const NOTES = en ? {
  'no-start-codon': 'no start codon', 'no-stop-codon': 'no stop codon',
  'not-a-multiple-of-three': 'not a multiple of three', 'internal-stop-codon': 'internal stop codon',
  'ambiguous-bases': 'ambiguous bases', 'too-short': 'too short',
} : {
  'no-start-codon': '開始コドンがない', 'no-stop-codon': '終止コドンがない',
  'not-a-multiple-of-three': '長さが3の倍数でない', 'internal-stop-codon': '途中に終止コドン',
  'ambiguous-bases': '曖昧な塩基', 'too-short': '短すぎる',
};

function showTargets(){
  const list = targets();
  const box = $('targets-read');
  if (!list.length){ box.innerHTML = `<p class="cs-note">${TEXT.nothingRead}</p>`; return; }
  const rows = list.slice(0, 50).map(t => {
    const i = t.info;
    const notes = i.notes.map(n => NOTES[n] || n).join(TEXT.and);
    return `<tr><td class="pd-mono">${escape(t.id)}</td><td>${num(i.length)} bp</td>`
      + `<td>${num(i.proteinLength)} aa</td><td>${i.gc.toFixed(1)} %</td>`
      + `<td>${escape(i.startCodon)} / ${escape(i.stopCodon || '—')}</td>`
      + `<td>${notes ? `<span class="cf-grade is-warning">${escape(notes)}</span>` : ''}</td></tr>`;
  });
  box.innerHTML = `<div class="tool-table"><table><thead><tr>`
    + TEXT.targetColumns.map(h => `<th>${h}</th>`).join('')
    + `</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
    + `<p class="cs-note pd-after">${TEXT.read(list.length)}`
    + `${list.length > 50 ? ' ' + TEXT.firstFifty(list.length) : ''}</p>`;
}

/* ---------- the reference ----------
   Either all the cDNA of Arabidopsis, fetched once from Ensembl Plants and kept in this browser, or a
   FASTA file of the user's own. Nothing is sent anywhere: the file is read in the browser. */

const DB_NAME = 'cellfree', STORE = 'reference';
function openDb(){
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
/* Some browsers (private windows, tight privacy settings) never settle an IndexedDB request. Waiting
   for one would leave the page looking stuck, so a request that has not answered in a few seconds is
   given up on and the reference is simply loaded again. */
const WAIT = 5000;
const inTime = promise => Promise.race([promise, new Promise(r => setTimeout(() => r(null), WAIT))]);

async function kept(key){
  try {
    const db = await inTime(openDb());
    if (!db) return null;
    return await new Promise((resolve, reject) => {
      const request = db.transaction(STORE).objectStore(STORE).get(key);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  } catch { return null; }
}
async function keep(key, value){
  try {
    const db = await inTime(openDb());
    if (!db) return false;
    await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const request = transaction.objectStore(STORE).put(value, key);
      // A value that is too large fails the request and aborts the transaction; settle on any of these.
      request.onerror = () => reject(request.error);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    return true;
  } catch { return false; }
}

const chosenReference = () => document.querySelector('input[name=cf-reference]:checked').value;

function showReference(extra = ''){
  $('ref-status').textContent = reference
    ? TEXT.loaded(reference.name, reference.entries.length, reference.seq.length) + (extra ? ' ' + extra : '')
    : chosenReference() === 'none' ? TEXT.noReference : TEXT.notLoaded;
}

function progress(fraction){
  $('ref-progress').hidden = fraction == null;
  if (fraction != null) $('ref-bar').style.width = `${Math.min(100, fraction * 100).toFixed(1)}%`;
}

// Reads FASTA from a stream of text, keeping the page responsive.
async function readStream(stream, name, onProgress){
  const builder = referenceBuilder({name});
  const reader = stream.getReader();
  for (;;){
    const {value, done} = await reader.read();
    if (done) break;
    builder.push(value);
    onProgress?.(builder);
    await new Promise(r => setTimeout(r));
  }
  return builder.finish();
}

const textStream = (stream, gzip) => (gzip ? stream.pipeThrough(new DecompressionStream('gzip')) : stream)
  .pipeThrough(new TextDecoderStream());

async function loadFromEnsembl(){
  const file = CDNA_FILES[0];
  $('ref-load').disabled = true;
  try {
    const saved = unpackReference(await kept(file.url));
    if (saved){ reference = saved; showReference(); return; }
    $('ref-status').textContent = TEXT.fetching;
    const response = await fetch(file.url);
    if (!response.ok) throw new Error(TEXT.refFailed);
    const total = Number(response.headers.get('content-length')) || file.size;
    let got = 0;
    const counted = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller){
        got += chunk.byteLength;
        progress(got / total);
        $('ref-status').textContent = TEXT.fetchingPart(got / total);
        controller.enqueue(chunk);
      },
    }));
    reference = await readStream(textStream(counted, true), file.name);
    progress(null);
    const stored = await keep(file.url, packReference(reference));
    showReference(stored ? TEXT.refSaved : TEXT.refNotSaved);
  } catch (e){
    progress(null);
    reference = null;
    $('ref-status').textContent = TEXT.refFailed + ' ' + e.message;
  } finally {
    $('ref-load').disabled = false;
  }
}

async function loadFromFile(file){
  const gzip = /\.gz$/i.test(file.name);
  progress(0);
  const total = file.size || 1;
  try {
    reference = await readStream(textStream(file.stream(), gzip), file.name, builder => {
      $('ref-status').textContent = TEXT.reading(builder.sequences, builder.bases);
      if (!gzip) progress(Math.min(1, builder.bases / total));
    });
    showReference();
  } catch (e){
    reference = null;
    $('ref-status').textContent = TEXT.refFailed + ' ' + e.message;
  }
  progress(null);
}

function updateReference(){
  const choice = chosenReference();
  $('ref-ensembl').hidden = choice !== 'ensembl';
  $('ref-fasta').hidden = choice !== 'fasta';
  // Each source keeps its own reference: switching away from one drops what it had loaded.
  reference = null;
  $('ref-file').value = '';
  showReference();
  if (choice === 'ensembl') useKeptReference();
}

// Use the reference kept from an earlier visit, without fetching anything.
async function useKeptReference(){
  const saved = unpackReference(await kept(CDNA_FILES[0].url));
  if (saved && chosenReference() === 'ensembl'){
    reference = saved;
    showReference();
  }
}

/* ---------- designing ---------- */

const value = (id, fallback) => {
  const raw = $(id).value.trim();
  if (raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
};

const settings = () => ({
  minLength: value('min-length', PREFERRED.minLength),
  maxLength: value('max-length', PREFERRED.maxLength),
  optTm: value('opt-tm', DEFAULTS.optTm),
  minTm: value('min-tm', PREFERRED.minTm),
  maxTm: value('max-tm', PREFERRED.maxTm),
  maxTmDiff: value('tm-diff', PREFERRED.maxTmDiff),
  minGc: value('min-gc', PREFERRED.minGc),
  maxGc: value('max-gc', PREFERRED.maxGc),
  maxOligoLength: value('max-oligo', DEFAULTS.maxOligoLength),
  monovalent: value('monovalent', DEFAULTS.monovalent),
  divalent: value('divalent', DEFAULTS.divalent),
  dntp: value('dntp', DEFAULTS.dntp),
  oligo: value('oligo', DEFAULTS.oligo),
  tag: $('tag').value,
});

const searchSettings = () => ({
  maxMismatches: value('max-mismatches', SEARCH_DEFAULTS.maxMismatches),
  maxEndMismatches: value('max-end-mismatches', SEARCH_DEFAULTS.maxEndMismatches),
  minProduct: value('min-product', SEARCH_DEFAULTS.minProduct),
  maxProduct: value('max-product', SEARCH_DEFAULTS.maxProduct),
});

async function run(){
  if (running) return;
  const list = targets();
  $('message').textContent = '';
  if (!list.length){ $('message').textContent = TEXT.noTargets; return; }
  running = true; stopped = false;
  $('run').disabled = true; $('stop').disabled = false;
  $('run-progress').hidden = false;
  const bar = $('run-bar');
  const region = {mode: $('mode').value, from: value('from', 1), to: value('to', null)};
  const condition = $('condition').value;
  const manualF = $('manual-f').value.trim(), manualR = $('manual-r').value.trim();
  const common = {...settings(), region, condition, system, reference, search: searchSettings()};
  results = [];
  for (let i = 0; i < list.length; i++){
    if (stopped) break;
    const t = list[i];
    $('format').textContent = TEXT.working(i + 1, list.length, t.id);
    bar.style.width = `${((i + 1) / list.length * 100).toFixed(1)}%`;
    await new Promise(r => setTimeout(r));
    let result;
    try {
      result = designTarget(t.sequence, {
        ...common,
        id: t.id,
        targetId: t.id,
        ...(i === 0 && (manualF || manualR) ? {forward: manualF, reverse: manualR} : {}),
      });
    } catch (e){
      result = {error: e.message};
    }
    results.push({...result, id: t.id, description: t.description});
  }
  running = false;
  $('run').disabled = false; $('stop').disabled = true;
  $('run-progress').hidden = true;
  $('format').textContent = stopped ? TEXT.stopped : '';
  selected = 0;
  render();
}

/* ---------- showing the results ---------- */

const GRADES = ['PASS', 'WARNING', 'FAIL'];
const gradeClass = g => `cf-grade is-${g.toLowerCase()}`;
const grade = g => `<span class="${gradeClass(g)}">${g}</span>`;

function render(){
  const empty = !results.length;
  $('copy').disabled = empty;
  $('svg').disabled = empty;
  if (empty){
    $('map').innerHTML = `<p class="tool-empty pd-empty">${TEXT.empty}</p>`;
    $('table').innerHTML = '';
    $('counts').textContent = '';
    $('detail').innerHTML = '';
    exportButtons();
    return;
  }
  const counts = {PASS: 0, WARNING: 0, FAIL: 0};
  for (const r of results) counts[r.error ? 'FAIL' : r.grade] = (counts[r.error ? 'FAIL' : r.grade] || 0) + 1;

  const rows = results.map((r, i) => {
    if (r.error) return `<tr data-i="${i}"><td class="pd-mono">${escape(r.id)}</td>`
      + `<td>${grade('FAIL')}</td><td colspan="5">${escape(r.error)}</td></tr>`;
    const off = r.specificity?.evaluated ? num(r.specificity.offTarget.length) : '—';
    const notes = (r.primers?.reasons || r.reasons || []).map(reason).join(TEXT.and);
    return `<tr data-i="${i}" class="${i === selected ? 'is-selected' : ''}">`
      + `<td class="pd-mono">${escape(r.id)}</td>`
      + `<td>${grade(r.grade)}</td>`
      + `<td>${r.forwardPrimer.tm.toFixed(1)} / ${r.reversePrimer.tm.toFixed(1)}</td>`
      + `<td>${num(r.region.protein.length)} aa</td>`
      + `<td>${num(r.template.length)} bp</td><td>${off}</td><td>${escape(notes)}</td></tr>`;
  }).join('');
  $('table').innerHTML = `<table><thead><tr>`
    + TEXT.columns.map(h => `<th>${h}</th>`).join('')
    + `</tr></thead><tbody>${rows}</tbody></table>`;
  for (const tr of $('table').querySelectorAll('tbody tr')){
    tr.addEventListener('click', () => { selected = Number(tr.dataset.i); render(); });
  }
  $('counts').innerHTML = (results.length > 1
    ? GRADES.filter(g => counts[g]).map(g => `<span>${grade(g)} ${counts[g]}</span>`).join('') : '')
    + (reference ? `<span>${TEXT.checkedAgainst(escape(reference.name))}</span>` : '');
  map();
  detail();
  exportButtons();
}

// The selected target, drawn as the other tools draw their map: at the top of the results.
function map(){
  const r = results[selected];
  if (!r || r.error){ $('map').innerHTML = `<p class="tool-empty pd-empty">${TEXT.empty}</p>`; return; }
  const legend = sequenceParts(r.template)
    .map(p => `<span class="cf-key">${escape(p.name)} ${num(p.from)}–${num(p.to)}</span>`).join('');
  $('map').innerHTML = templateMap(r.template, {forward: r.forwardPrimer, reverse: r.reversePrimer})
    + `<p class="cf-legend">${legend}</p>`;
}

function detail(){
  const r = results[selected];
  const box = $('detail');
  if (!r || r.error){
    box.innerHTML = `<p class="cs-note">${escape(r?.error || '')}</p>`;
    return;
  }
  const parts = sequenceParts(r.template);
  const coloured = parts.map(p => `<span style="color:${p.colour}">${escape(p.sequence)}</span>`).join('');
  const primerRow = (name, p) => `<tr><td>${name}</td><td class="pd-mono">${escape(p.sequence)}</td>`
    + `<td>${p.length} nt</td><td class="pd-mono">${escape(p.annealing)}</td>`
    + `<td>${p.annealingLength} nt</td><td>${p.tm.toFixed(1)} ℃</td><td>${p.gc.toFixed(1)} %</td>`
    + `<td>${p.self.any} / ${p.self.end} / ${p.hairpin}</td></tr>`;
  const u = r.universalReverse;
  box.innerHTML = `
    ${r.advice ? `<p class="cs-note">${TEXT.advice}</p>` : ''}
    <h3 class="pd-h3">${TEXT.primers}</h3>
    <div class="tool-table"><table><thead><tr>${TEXT.primerHead.map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${primerRow(TEXT.forward, r.forwardPrimer)}${primerRow(TEXT.reverse, r.reversePrimer)}</tbody>
    </table></div>
    <details class="tool-help">
      <summary>${TEXT.secondPcr}</summary>
      <div class="tool-table"><table><tbody>
        ${[system.secondPcrPrimers.SPU, system.secondPcrPrimers.deSP6E01, u].map(o =>
          `<tr><td>${escape(o.name)}</td><td class="pd-mono">${escape(o.sequence)}</td>`
          + `<td>${o.sequence.length} nt</td></tr>`).join('')}
      </tbody></table></div>
    </details>
    <h3 class="pd-h3">${TEXT.checks}</h3>
    <p class="cs-note">${r.template.check.ok
      ? TEXT.ok(escape(r.template.check.protein.slice(0, 40)), r.template.check.protein.length)
      : TEXT.problems(escape(r.template.check.problems.join(', ')))}
      ${r.sameProtein === false ? ` <b>${TEXT.differs}</b>` : ''}</p>
    ${specificityPanel(r)}
    <details class="tool-help">
      <summary>${TEXT.templateOf(escape(r.template.condition), r.template.length)}</summary>
      <p class="cf-seq">${coloured}</p>
    </details>`;
}

function specificityPanel(r){
  const s = r.specificity;
  const head = `<h3 class="pd-h3">${TEXT.specificity}</h3>`;
  if (!s?.evaluated) return `${head}<p class="cs-note">${TEXT.notEvaluated}</p>`;
  const rows = s.products.map(p => `<tr class="${p.onTarget ? '' : 'is-risk'}">
      <td class="pd-mono">${escape(p.id)}</td>
      <td>${p.onTarget ? `<span class="cf-grade is-pass">${TEXT.onTarget}</span>`
        : `<span class="cf-grade is-warning">${TEXT.offTarget}</span>`}</td>
      <td>${num(p.forward.from)}–${num(p.forward.to)} (${p.forward.strand})</td>
      <td>${num(p.reverse.from)}–${num(p.reverse.to)} (${p.reverse.strand})</td>
      <td>${p.forward.mismatches} / ${p.reverse.mismatches}</td>
      <td>${p.endMismatches}</td>
      <td>${num(p.size)} bp</td></tr>
    <tr class="${p.onTarget ? '' : 'is-risk'}"><td colspan="7"><pre class="cf-align">`
    + `${alignmentHtml(p.forward.alignment)}${alignmentHtml(p.reverse.alignment)}</pre></td></tr>`).join('');
  return `${head}
    <p class="cs-note">${s.specific ? TEXT.specific : TEXT.notSpecific(num(s.offTarget.length))}
      ${TEXT.searched(s)} ${s.truncated ? TEXT.truncated : ''}</p>
    <div class="tool-table pd-spec"><table><thead><tr>
      ${TEXT.specHead.map(h => `<th>${h}</th>`).join('')}</tr></thead>
      <tbody>${rows || `<tr><td colspan="7">${TEXT.noProduct}</td></tr>`}</tbody></table></div>`;
}

function alignmentHtml(a){
  if (!a) return '';
  const marked = Array.from(a.reference, (c, i) =>
    a.marks[i] === '|' ? escape(c) : `<span class="cf-mm">${escape(c)}</span>`).join('');
  return `${escape(a.primer)}  ${TEXT.primerLabel}\n${escape(a.marks)}\n${marked}  ${TEXT.referenceLabel}\n`;
}

/* ---------- taking things away ----------
   Two buttons sit with the results, as on every other tool of this site: the table in a form that can
   be pasted into a spreadsheet, and the picture as SVG. Everything else — the files a large design
   needs — is folded away under them. */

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

function download(name, text, type = 'text/plain'){
  const url = URL.createObjectURL(new Blob([text], {type: `${type};charset=utf-8`}));
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// The whole design as one table, with the specificity of the selected target under it.
function resultsText(){
  const lines = [PRIMER_COLUMNS.map(c => c.label).join('\t')];
  for (const row of primerRows(results)){
    lines.push(PRIMER_COLUMNS.map(c => row[c.key] ?? '').join('\t'));
  }
  const r = results[selected];
  if (r?.specificity?.evaluated && r.specificity.products.length){
    lines.push('', TEXT.specTitle(r.id), TEXT.specHead.join('\t'));
    for (const p of r.specificity.products){
      lines.push([p.id, p.onTarget ? TEXT.onTarget : TEXT.offTarget,
        `${p.forward.from}–${p.forward.to} (${p.forward.strand})`,
        `${p.reverse.from}–${p.reverse.to} (${p.reverse.strand})`,
        `${p.forward.mismatches} / ${p.reverse.mismatches}`, p.endMismatches, p.size].join('\t'));
    }
  }
  lines.push('', TEXT.footer(root.dataset.version, root.dataset.url, today, $('condition').value,
    tmConditions(settings()), reference));
  return lines.join('\n');
}

const selectedMap = () => {
  const r = results[selected];
  return templateMap(r.template, {forward: r.forwardPrimer, reverse: r.reversePrimer});
};

function exportButtons(){
  const context = () => ({
    version: VERSION,
    conditions: tmConditions(settings()),
    reference: reference ? {name: reference.name, sequences: reference.entries.length} : null,
  });
  const order = () => orderRows(results, {system, condition: $('condition').value,
    includeCommon: !$('have-common').checked});
  const r = () => results[selected];
  const files = [
    () => ['primers.csv', toCsv(primerRows(results), PRIMER_COLUMNS)],
    () => ['specificity.csv', specificityCsv(results)],
    () => ['primers.fa', primerFasta(results)],
    () => ['products.fa', productFasta(results)],
    () => ['proteins.fa', proteinFasta(results)],
    () => ['order.csv', toCsv(order(), ORDER_COLUMNS)],
    () => ['project.json', projectJson(results, context())],
  ];
  const copies = [
    () => r().template.sequence,
    () => `${r().id}_CFS_F\t${r().forwardPrimer.sequence}\n${r().id}_CFS_R\t${r().reversePrimer.sequence}`,
    () => r().template.check.protein,
  ];
  const off = results.length ? '' : ' disabled';
  $('export-buttons').innerHTML = [
    ...TEXT.files.map((name, i) => `<button type="button" class="tool-button" data-file="${i}"${off}>${name}</button>`),
    ...TEXT.copies.map((name, i) => `<button type="button" class="tool-button" data-text="${i}"${off}>${name}</button>`),
  ].join('');
  for (const b of $('export-buttons').querySelectorAll('[data-file]')){
    b.addEventListener('click', () => download(...files[Number(b.dataset.file)]()));
  }
  for (const b of $('export-buttons').querySelectorAll('[data-text]')){
    b.addEventListener('click', () => copyText(copies[Number(b.dataset.text)](), b));
  }
}

/* ---------- wiring ---------- */

const EXAMPLE = '>AT3G04120.1 GAPC1 (cytosolic GAPDH)\n'
  + 'ATGGCTGACAAGAAGATTAGGATCGGAATCAACGGATTCGGAAGAATTGGTCGTTTGGTTGCTAGAGTTGTTCTCCAGAGG\n'
  + 'GACGATGTTGAGCTCGTCGCTGTCAACGACCCCTTCATCACTACTGAGTACATGACCTACATGTTCAAGTACGACAGTGTT\n'
  + 'CACGGTCAATGGAAACACAATGAACTCAAGATCAAGGATGAGAAGACCCTTCTCTTCGGTGAGAAGCCAGTCACTGTTTTC\n'
  + 'GGCATCAGGAACCCTGAGGATATCCCATGGGCCGAGGCTGGAGCTGACTACGTTGTTGAGTCTACTGGTGTCTTCACTGAC\n'
  + 'AAAGACAAGGCTGCAGCTCACTTGAAGGGTGGTGCCAAGAAGGTTGTTATCTCTGCCCCCAGCAAAGACGCTCCAATGTTT\n'
  + 'GTTGTTGGTGTCAACGAGCACGAATACAAGTCCGACCTTGACATTGTCTCCAACGCTAGCTGCACCACTAACTGCCTTGCT\n'
  + 'CCCCTTGCCAAGGTTATCAATGACAGATTTGGAATTGTTGAGGGTCTTATGACTACAGTCCACTCAATCACTGCTACTCAG\n'
  + 'AAGACTGTTGATGGGCCTTCAATGAAGGACTGGAGAGGTGGAAGAGCTGCTTCATTCAACATTATTCCCAGCAGCACTGGA\n'
  + 'GCTGCCAAGGCTGTCGGAAAGGTGCTTCCAGCTCTTAACGGAAAGTTGACTGGAATGTCTTTCCGTGTCCCAACCGTTGAT\n'
  + 'GTCTCAGTTGTTGACCTTACTGTCAGACTCGAGAAAGCTGCTACCTACGATGAAATCAAAAAGGCTATCAAGGAGGAATCC\n'
  + 'GAAGGCAAACTCAAGGGAATCCTTGGATACACCGAGGATGATGTTGTCTCAACTGACTTCGTTGGCGACAACAGGTCGAGC\n'
  + 'ATTTTTGACGCCAAGGCTGGAATTGCATTGAGCGACAAGTTTGTGAAATTGGTGTCATGGTACGACAACGAATGGGGTTAC\n'
  + 'AGTTCCCGTGTGGTCGACTTGATCGTCCACATGTCAAAGGCCTAA\n';

function resetConditions(){
  const d = DEFAULTS, p = PREFERRED, q = SEARCH_DEFAULTS;
  const set = {
    'min-length': p.minLength, 'max-length': p.maxLength,
    'min-tm': p.minTm, 'opt-tm': d.optTm, 'max-tm': p.maxTm, 'tm-diff': p.maxTmDiff,
    'min-gc': p.minGc, 'max-gc': p.maxGc, 'max-oligo': d.maxOligoLength,
    monovalent: d.monovalent, divalent: d.divalent, dntp: d.dntp, oligo: d.oligo,
    'max-mismatches': q.maxMismatches, 'max-end-mismatches': q.maxEndMismatches,
    'min-product': q.minProduct, 'max-product': q.maxProduct,
  };
  for (const [id, v] of Object.entries(set)) $(id).value = v;
}

$('targets').addEventListener('input', showTargets);
$('run').addEventListener('click', run);
$('stop').addEventListener('click', () => { stopped = true; });
$('reset').addEventListener('click', resetConditions);
// As on the other tools, the example fills the form and designs straight away.
$('sample').addEventListener('click', () => {
  $('targets').value = EXAMPLE;
  showTargets();
  run();
});
$('clear').addEventListener('click', () => {
  $('targets').value = ''; results = []; showTargets(); render();
});
$('copy').addEventListener('click', () => copyText(resultsText(), $('copy')));
$('svg').addEventListener('click', () => {
  download(`${results[selected].id}_template.svg`, selectedMap(), 'image/svg+xml');
});
$('have-common').addEventListener('change', exportButtons);
$('mode').addEventListener('change', () => {
  const custom = $('mode').value !== 'full';
  $('from').disabled = !custom;
  $('to').disabled = !custom;
});

$('file').addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) file.text().then(text => { $('targets').value = text; showTargets(); });
});
$('ref-file').addEventListener('change', e => e.target.files[0] && loadFromFile(e.target.files[0]));
$('ref-load').addEventListener('click', loadFromEnsembl);
for (const radio of document.querySelectorAll('input[name=cf-reference]')){
  radio.addEventListener('change', updateReference);
}

// The citation carries the date the tool was used.
const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
for (const span of root.querySelectorAll('[data-today]')) span.textContent = today;
for (const button of root.querySelectorAll('[data-copy^="cf-cite"]')){
  button.addEventListener('click', () => {
    const p = document.getElementById(button.dataset.copy);
    copyText(p.dataset.citation + (en ? ` (accessed ${today})` : `（参照 ${today}）`), button);
  });
}

$('mode').dispatchEvent(new Event('change'));
updateReference();
showTargets();
render();
