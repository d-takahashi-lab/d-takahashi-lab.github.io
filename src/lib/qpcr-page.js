// Browser side of the qPCR Primer Designer: reads the form, fetches transcripts from Ensembl, loads the
// reference sequences, draws the map and the tables, copies and saves results. The design and the
// specificity check live in qpcr.js. The page language comes from <html lang>.
import {
  DEFAULTS, SEARCH_DEFAULTS, CDNA_FILES, design, specificityOfAll, parseGeneId, transcriptModels,
  junctionsOf, referenceBuilder, parseFasta, cleanSequence, geneUrl, cdnaUrl,
  packReference, unpackReference,
} from './qpcr.js';
import {PRIMER3_VERSION} from './primer3.js';

const root = document.getElementById('qpcr');
const en = document.documentElement.lang === 'en';
const $ = id => document.getElementById('qpcr-' + id);
const checked = name => document.querySelector(`input[name=qpcr-${name}]:checked`).value;
const num = n => n.toLocaleString('en-US');

const TEXT = en ? {
  noGene: 'Enter a gene ID or name (for example AT2G33600 or CRL2).',
  badGene: 'Not a gene ID or name. Examples: AT2G33600, AT2G33600.1, CRL2.',
  notFound: id => `${id} was not found in Ensembl Plants.`,
  network: 'Could not reach Ensembl. Check the connection and try again, or paste the sequence instead.',
  fetching: 'Fetching the transcript from Ensembl…',
  designing: 'Designing…',
  searching: 'Checking what else the primers would amplify…',
  noFasta: 'Paste a cDNA sequence (FASTA format or just the sequence).',
  manyFasta: (n, name) => `The FASTA has ${n} sequences; the first (${name || 'no name'}) is used.`,
  dropped: n => `${n} characters that are not bases were ignored.`,
  badJunctions: 'Exon junctions must be positions in the sequence, separated by spaces or commas.',
  errors: {
    settings: r => `Check the conditions (${r.fields.map(f => ({size: 'length', tm: 'Tm', gc: 'GC content', product: 'product length', count: 'number of candidates: 1–20'})[f]).join(', ')}).`,
    short: 'The sequence is shorter than the product length asked for.',
    'single-exon': 'This transcript has only one exon, so there is no intron to design across. Choose “No constraint”.',
    'single-exon-fasta': 'The exon junctions of this sequence are not known, so there is no intron to design across. Enter the junctions above, or choose “No constraint”.',
    primer3: r => `Primer3: ${r.message}`,
    none: 'No primers met the conditions. Try widening the Tm or GC ranges, or the product length.',
  },
  gene: g => `${g.id}${g.name ? ` (${g.name})` : ''}${g.description ? `: ${g.description.replace(/\s*\[Source:.*$/, '')}` : ''}`,
  transcript: (t, n) => `${t.id}: ${num(t.length)} bp, ${t.exons.length} ${t.exons.length === 1 ? 'exon' : 'exons'}${t.canonical ? ', canonical' : ''}${n > 1 ? ` (${n} transcripts; choose one above)` : ''}.`,
  option: t => `${t.id} — ${num(t.length)} bp, ${t.exons.length} ${t.exons.length === 1 ? 'exon' : 'exons'}${t.canonical ? ', canonical' : ''}`,
  read: (name, length) => `${name}: ${num(length)} bp.`,
  head: ['', 'Forward (5′→3′)', 'Reverse (5′→3′)', 'Tm F / R (°C)', 'Product', 'Junction', 'Risk'],
  copyHead: ['Pair', 'Forward (5′→3′)', 'Forward length', 'Forward Tm (°C)', 'Forward GC (%)', 'Forward position',
    'Reverse (5′→3′)', 'Reverse length', 'Reverse Tm (°C)', 'Reverse GC (%)', 'Reverse position',
    'Product (bp)', 'Exon junctions in the product', 'Primer across a junction', 'Sequences at risk of being amplified', 'Other products', 'Penalty'],
  bp: 'bp',
  yes: 'yes', no: 'no', none: '—',
  notChecked: 'not checked',
  specTitle: n => `What else the primers would amplify (pair ${n})`,
  specNone: 'No other sequence in the reference would be amplified under these conditions.',
  specNotLoaded: 'The reference has not been loaded, so specificity was not checked. Press “Load the reference”.',
  specHead: ['Sequence', 'Gene', 'Product', 'Mismatches F / R', 'In the 3′ end', 'Verdict'],
  onTarget: 'target', variant: 'other transcript', offTarget: 'other', risky: 'at risk', tolerated: 'enough mismatches',
  truncated: 'Only the first products found are shown.',
  specSummary: (on, off, risky) => `${on} product${on === 1 ? '' : 's'} on the target, ${off} on other sequences, of which ${risky} ${risky === 1 ? 'is' : 'are'} a risk.`,
  sorted: 'Pairs with nothing else at risk of being amplified are listed first.',
  specificPairs: (n, all) => `${n} of ${all} pairs would amplify nothing else.`,
  refNone: 'No reference loaded.',
  refReady: (name, entries, bases) => `Reference: ${name} — ${num(entries)} sequences, ${num(bases)} bases.`,
  refLoading: p => `Loading the reference… ${Math.round(p * 100)}%`,
  refReading: bases => `Reading… ${num(bases)} bases`,
  refFailed: 'Could not load the reference. Check the connection and try again.',
  refSaved: 'Kept in this browser for next time.',
  refNotSaved: 'It could not be kept in this browser, so it will have to be loaded again next time.',
  copied: 'Copied',
  zones: 'Grey boxes: exons. Red line: the product.',
  spans: 'The marked primer lies across an exon junction.',
  footer: (v, url, date, s, q) => `Designed with qPCR Primer Designer version ${v} (${url}) and Primer3 ${PRIMER3_VERSION} on ${date}. Conditions: length ${s.minSize}–${s.maxSize} nt (opt. ${s.optSize}), Tm ${s.minTm}–${s.maxTm} °C (opt. ${s.optTm}, at most ${s.maxTmDiff} °C apart), GC ${s.minGc}–${s.maxGc}%, GC clamp ${s.gcClamp}, product ${s.minProduct}–${s.maxProduct} bp, ${{flank: 'product spanning an intron', span: `primer across an exon junction (${s.junction5} bases on its 5′ side, ${s.junction3}–${s.junctionMax3} on its 3′ side)`, any: 'no intron constraint'}[s.junction]}, product Tm ${s.productMinTm}–${s.productMaxTm} °C, at most ${s.maxPolyX} identical bases in a row; the settings of Primer-BLAST.${q ? ` Specificity against ${q.name} (${num(q.entries)} sequences): a sequence counts as safe with at least ${q.settings.minMismatch} mismatches to a primer including ${q.settings.minEndMismatch} in the last ${q.settings.endWindow} bases, products of ${q.settings.minProduct}–${q.settings.maxProduct} bp.` : ''}`,
  source: name => `Template: ${name}.`,
} : {
  noGene: '遺伝子のIDか名前を入れてください（例：AT2G33600、CRL2）。',
  badGene: '遺伝子のIDか名前として読めません。例：AT2G33600、AT2G33600.1、CRL2',
  notFound: id => `${id}はEnsembl Plantsに見つかりませんでした。`,
  network: 'Ensemblにつながりませんでした。接続を確かめてもう一度試すか、配列を貼り付けてください。',
  fetching: 'Ensemblから転写産物を取り寄せています…',
  designing: '設計しています…',
  searching: 'ほかに増える配列がないか調べています…',
  noFasta: 'cDNAの配列を貼り付けてください（FASTA形式または配列だけ）。',
  manyFasta: (n, name) => `FASTAに${n}本の配列があります。最初の配列（${name || '名前なし'}）を使います。`,
  dropped: n => `塩基でない文字を${n}字無視しました。`,
  badJunctions: 'エキソンの区切りは、配列中の位置を空白かコンマで区切って入れてください。',
  errors: {
    settings: r => `条件を確かめてください（${r.fields.map(f => ({size: '長さ', tm: 'Tm', gc: 'GC含量', product: '増幅産物の長さ', count: '候補の数は1〜20'})[f]).join('、')}）。`,
    short: '配列が、指定した増幅産物の長さより短いです。',
    'single-exon': 'この転写産物はエキソンが1つなので、イントロンをはさむ設計はできません。「指定しない」を選んでください。',
    'single-exon-fasta': 'この配列のエキソンの区切りが分からないため、イントロンをはさむ設計はできません。上の「エキソンの区切り」に位置を入れるか、「指定しない」を選んでください。',
    primer3: r => `Primer3：${r.message}`,
    none: '条件に合うプライマーが見つかりませんでした。TmやGC含量、増幅産物の長さの範囲を広げてみてください。',
  },
  gene: g => `${g.id}${g.name ? `（${g.name}）` : ''}${g.description ? `：${g.description.replace(/\s*\[Source:.*$/, '')}` : ''}`,
  transcript: (t, n) => `${t.id}：${num(t.length)} bp、エキソン${t.exons.length}個${t.canonical ? '、代表の転写産物' : ''}。${n > 1 ? `この遺伝子には${n}個の転写産物があります。上で選べます。` : ''}`,
  option: t => `${t.id} — ${num(t.length)} bp、エキソン${t.exons.length}個${t.canonical ? '、代表' : ''}`,
  read: (name, length) => `${name}：${num(length)} bp`,
  head: ['', 'フォワード (5′→3′)', 'リバース (5′→3′)', 'Tm F / R (℃)', '産物', '区切り', '増える恐れ'],
  copyHead: ['ペア', 'フォワード (5′→3′)', 'フォワードの長さ', 'フォワードのTm (℃)', 'フォワードのGC (%)', 'フォワードの位置',
    'リバース (5′→3′)', 'リバースの長さ', 'リバースのTm (℃)', 'リバースのGC (%)', 'リバースの位置',
    '増幅産物 (bp)', '産物に入るエキソンの区切り', '区切りをまたぐプライマー', '増える恐れのある配列', 'そのほかの産物', 'ペナルティ'],
  bp: 'bp',
  yes: 'あり', no: 'なし', none: '—',
  notChecked: '調べていません',
  specTitle: n => `このプライマーが増やしうる配列（ペア${n}）`,
  specNone: 'この条件では、参照配列の中にほかに増える配列はありませんでした。',
  specNotLoaded: '参照配列が読み込まれていないため、特異性は調べていません。「参照配列を読み込む」を押してください。',
  specHead: ['配列', '遺伝子', '産物', 'ミスマッチ F / R', '3′端', '判定'],
  onTarget: '目的', variant: '別の転写産物', offTarget: 'ほか', risky: '増える恐れ', tolerated: 'ミスマッチ十分',
  truncated: '見つかった産物のうち、最初の分だけを表示しています。',
  specSummary: (on, off, risky) => `目的の配列で${on}個、ほかの配列で${off}個の産物ができ、そのうち${risky}個は増える恐れがあります。`,
  sorted: 'ほかに増える恐れのない組を上に並べています。',
  specificPairs: (n, all) => `${all}組のうち${n}組は、ほかに増える配列がありません。`,
  refNone: '参照配列は読み込まれていません。',
  refReady: (name, entries, bases) => `参照配列：${name} — ${num(entries)}本、${num(bases)}塩基`,
  refLoading: p => `参照配列を読み込んでいます… ${Math.round(p * 100)}%`,
  refReading: bases => `読み込み中… ${num(bases)}塩基`,
  refFailed: '参照配列を読み込めませんでした。接続を確かめてもう一度試してください。',
  refSaved: '次回のためにブラウザに保存しました。',
  refNotSaved: 'ブラウザに保存できなかったため、次回も読み込み直しが必要です。',
  copied: 'コピーしました',
  zones: '灰色の枠：エキソン　赤い線：増幅産物',
  spans: '印のあるプライマーがエキソンの区切りをまたぎます。',
  footer: (v, url, date, s, q) => `qPCR Primer Designer バージョン${v}（${url}）とPrimer3 ${PRIMER3_VERSION}で${date}に設計。条件：長さ${s.minSize}–${s.maxSize} nt（最適${s.optSize}）、Tm ${s.minTm}–${s.maxTm} ℃（最適${s.optTm}、組内の差${s.maxTmDiff} ℃以内）、GC ${s.minGc}–${s.maxGc}%、GCクランプ${s.gcClamp}、増幅産物${s.minProduct}–${s.maxProduct} bp、${{flank: '産物がイントロンをはさむ', span: `プライマーがエキソンの区切りをまたぐ（5′側${s.junction5}塩基以上、3′側${s.junction3}–${s.junctionMax3}塩基）`, any: 'イントロンの指定なし'}[s.junction]}、産物のTm ${s.productMinTm}–${s.productMaxTm} ℃、同じ塩基の連続${s.maxPolyX}個まで（Primer-BLASTと同じ設定）。${q ? `特異性は${q.name}（${num(q.entries)}本）に対して確認：目的外の配列は合計${q.settings.minMismatch}個以上（うち3′端${q.settings.endWindow}塩基に${q.settings.minEndMismatch}個以上）のミスマッチがあれば増えないとみなし、産物は${q.settings.minProduct}–${q.settings.maxProduct} bpを対象とした。` : ''}`,
  source: name => `鋳型：${name}`,
};

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const escape = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);

/* ---------- Form ---------- */
function updateForm(){
  const ath = checked('source') === 'ath';
  $('ath').hidden = !ath;
  $('fasta-box').hidden = ath;
  const reference = checked('reference');
  $('ref-ensembl').hidden = reference !== 'ensembl';
  $('ref-fasta').hidden = reference !== 'fasta';
}

function settings(){
  const v = id => Number($(id).value);
  // Conditions that are not on the form (complementarity, salt, junction overlaps) keep their defaults.
  return {
    ...DEFAULTS,
    minSize: v('min-size'), optSize: v('opt-size'), maxSize: v('max-size'),
    minTm: v('min-tm'), optTm: v('opt-tm'), maxTm: v('max-tm'), maxTmDiff: v('tm-diff'),
    minGc: v('min-gc'), maxGc: v('max-gc'), gcClamp: v('gc-clamp'), maxPolyX: v('poly-x'),
    minProduct: v('min-product'), maxProduct: v('max-product'),
    productMinTm: v('product-min-tm'), productMaxTm: v('product-max-tm'),
    junction: $('junction').value,
    count: v('count'),
  };
}

function searchSettings(){
  const v = id => Number($(id).value);
  return {
    ...SEARCH_DEFAULTS,
    seed: v('seed'),
    ignoreMismatch: v('ignore-mismatch'),
    minMismatch: v('min-mismatch'),
    endWindow: v('end-window'), minEndMismatch: v('min-end-mismatch'),
    minProduct: v('search-min'), maxProduct: v('search-max'),
    spliceVariants: $('splice').checked,
  };
}

function resetConditions(){
  const d = DEFAULTS, q = SEARCH_DEFAULTS;
  const set = {
    'min-size': d.minSize, 'opt-size': d.optSize, 'max-size': d.maxSize,
    'min-tm': d.minTm, 'opt-tm': d.optTm, 'max-tm': d.maxTm, 'tm-diff': d.maxTmDiff,
    'min-gc': d.minGc, 'max-gc': d.maxGc, 'gc-clamp': d.gcClamp, 'poly-x': d.maxPolyX,
    'min-product': d.minProduct, 'max-product': d.maxProduct, count: d.count,
    'product-min-tm': d.productMinTm, 'product-max-tm': d.productMaxTm,
    seed: q.seed, 'ignore-mismatch': q.ignoreMismatch, 'min-mismatch': q.minMismatch,
    'end-window': q.endWindow, 'min-end-mismatch': q.minEndMismatch,
    'search-min': q.minProduct, 'search-max': q.maxProduct,
  };
  for (const [id, value] of Object.entries(set)) $(id).value = value;
  $('junction').value = d.junction;
  $('splice').checked = q.spliceVariants;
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

/* ---------- Reference sequences ---------- */
let reference = null; // {seq, entries, name}

const DB_NAME = 'qpcr', STORE = 'reference';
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

function showReference(extra = ''){
  $('ref-status').textContent = reference
    ? `${TEXT.refReady(reference.name, reference.entries.length, reference.seq.length)}${extra ? ' ' + extra : ''}`
    : TEXT.refNone;
}
function progress(fraction){
  $('ref-progress').hidden = fraction == null;
  if (fraction != null) $('ref-bar').style.width = `${Math.min(100, Math.round(fraction * 100))}%`;
}

// Reads FASTA from a stream of text, keeping the page responsive.
async function readStream(stream, name, onProgress){
  const builder = referenceBuilder({name});
  const reader = stream.getReader();
  for (;;){
    const {value, done} = await reader.read();
    if (done) break;
    builder.push(value);
    onProgress?.(builder.bases);
  }
  return builder.finish();
}

const textStream = (stream, gzip) => (gzip ? stream.pipeThrough(new DecompressionStream('gzip')) : stream)
  .pipeThrough(new TextDecoderStream());

async function loadFromEnsembl(file){
  const key = file.url;
  const saved = unpackReference(await kept(key));
  if (saved){
    reference = saved;
    showReference();
    return;
  }
  const response = await fetch(file.url);
  if (!response.ok) throw new Error(TEXT.refFailed);
  const total = Number(response.headers.get('content-length')) || file.size;
  let got = 0;
  const counted = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller){
      got += chunk.byteLength;
      progress(got / total);
      $('ref-status').textContent = TEXT.refLoading(got / total);
      controller.enqueue(chunk);
    },
  }));
  reference = await readStream(textStream(counted, true), file.name);
  progress(null);
  const stored = await keep(key, {...packReference(reference), date: today()});
  showReference(stored ? TEXT.refSaved : TEXT.refNotSaved);
}

async function loadFromFile(file){
  const gzip = /\.gz$/i.test(file.name);
  $('ref-status').textContent = TEXT.refReading(0);
  reference = await readStream(textStream(file.stream(), gzip), file.name, bases => {
    $('ref-status').textContent = TEXT.refReading(bases);
  });
  showReference();
}

/* ---------- Run ---------- */
let last = null, selected = 0, running = false;

function parseJunctions(text, length){
  const list = text.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (list.some(n => !Number.isInteger(n) || n < 1 || n >= length)) return null;
  return [...new Set(list)].sort((a, b) => a - b).map(n => n - 1);
}

async function run(){
  if (running) return;
  running = true;
  $('run').disabled = true;
  $('message').textContent = '';
  $('format').textContent = '';
  const notes = [];
  try {
    const s = settings();
    let template, name, junctions = [], gene = null, transcript = null, transcripts = [];
    if (checked('source') === 'ath'){
      const text = $('gene').value.trim();
      if (!text) throw new Error(TEXT.noGene);
      const id = parseGeneId(text);
      if (!id) throw new Error(TEXT.badGene);
      $('format').textContent = TEXT.fetching;
      const looked = await getJson(geneUrl(id.gene));
      if (!looked) throw new Error(TEXT.notFound(id.gene));
      gene = transcriptModels(looked);
      transcripts = gene.transcripts;
      if (!transcripts.length) throw new Error(TEXT.notFound(id.gene));
      if ($('transcript').dataset.gene !== gene.id){
        $('transcript').innerHTML = transcripts.map(t => `<option value="${escape(t.id)}">${escape(TEXT.option(t))}</option>`).join('');
        $('transcript').dataset.gene = gene.id;
        if (id.transcript && transcripts.some(t => t.id === id.transcript)) $('transcript').value = id.transcript;
      }
      $('transcript-box').hidden = transcripts.length < 2;
      transcript = transcripts.find(t => t.id === $('transcript').value) || transcripts[0];
      const sequence = await getJson(cdnaUrl(transcript.id));
      if (!sequence?.seq) throw new Error(TEXT.notFound(transcript.id));
      template = sequence.seq.toUpperCase();
      junctions = junctionsOf(transcript.exons).filter(j => j < template.length - 1);
      name = `${transcript.id}${gene.name ? ` (${gene.name})` : ''}`;
      notes.push(TEXT.gene(gene), TEXT.transcript(transcript, transcripts.length));
    } else {
      const records = parseFasta($('fasta').value);
      if (!records.length) throw new Error(TEXT.noFasta);
      if (records.length > 1) notes.push(TEXT.manyFasta(records.length, records[0].name));
      const {dropped} = cleanSequence($('fasta').value.split(/\r?\n/).filter(l => !l.startsWith('>')).join(''));
      if (dropped) notes.push(TEXT.dropped(dropped));
      template = records[0].sequence;
      name = records[0].name || 'FASTA';
      const text = $('junctions').value.trim();
      if (text){
        const parsed = parseJunctions(text, template.length);
        if (!parsed) throw new Error(TEXT.badJunctions);
        junctions = parsed;
      }
    }
    $('format').textContent = TEXT.designing;
    const result = await design({template, junctions, settings: s});
    if (result.error){
      const key = result.error === 'single-exon' && checked('source') === 'fasta' ? 'single-exon-fasta' : result.error;
      const e = TEXT.errors[key];
      throw new Error(typeof e === 'function' ? e(result) : e);
    }
    if (!result.pairs.length){
      const ex = result.explain;
      throw new Error(`${TEXT.errors.none}\nF: ${ex.left || ''}\nR: ${ex.right || ''}`);
    }
    let spec = null;
    if (checked('reference') !== 'none' && reference){
      $('format').textContent = TEXT.searching;
      await new Promise(r => setTimeout(r, 0));
      const target = transcript?.id || name;
      const category = entry => {
        if (entry.id === target || entry.name === target) return 'target';
        if (gene && (entry.gene === gene.id || entry.id === gene.id || transcripts.some(t => t.id === entry.id))) return 'variant';
        return 'other';
      };
      const search = searchSettings();
      spec = {
        results: specificityOfAll(reference, result.pairs, search, category),
        name: reference.name,
        entries: reference.entries.length,
        settings: search,
      };
      // As Primer-BLAST does, put the pairs that nothing else would amplify first.
      const order = result.pairs.map((_, i) => i)
        .sort((a, b) => spec.results[a].risky.length - spec.results[b].risky.length || a - b);
      result.pairs = order.map(i => result.pairs[i]);
      spec.results = order.map(i => spec.results[i]);
    } else if (checked('reference') !== 'none'){
      notes.push(TEXT.specNotLoaded);
    }
    last = {template, name, junctions, transcript, gene, result, spec, settings: result.settings};
    selected = 0;
    $('format').textContent = [TEXT.read(name, template.length), ...notes].join(' ');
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
function riskText(i){
  if (!last.spec) return TEXT.notChecked;
  const s = last.spec.results[i];
  return s.risky.length ? String(s.risky.length) : TEXT.none;
}

function render(){
  const {result} = last;
  const rows = result.pairs.map((p, i) => `<tr class="${i === selected ? 'is-selected' : ''}" data-pair="${i}" tabindex="0">
    <th>${i + 1}</th>
    <td class="cs-left pd-mono">${p.left.sequence}<span class="pd-pos">${num(p.left.start + 1)}–${num(p.left.end + 1)} · ${p.left.length} nt</span></td>
    <td class="cs-left pd-mono">${p.right.sequence}<span class="pd-pos">${num(p.right.start + 1)}–${num(p.right.end + 1)} · ${p.right.length} nt</span></td>
    <td>${p.left.tm.toFixed(1)} / ${p.right.tm.toFixed(1)}</td>
    <td class="tool-lt">${num(p.productSize)}</td>
    <td>${p.junctionsInPrimers.length ? '*' : p.junctions.length || TEXT.none}</td>
    <td>${riskText(i)}</td>
  </tr>`).join('');
  $('table').innerHTML = `<table class="pd-table"><thead><tr>${TEXT.head.map((h, i) => `<th${i === 1 || i === 2 ? ' class="cs-left"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
  $('table').querySelectorAll('tr[data-pair]').forEach(tr => {
    const pick = () => { selected = Number(tr.dataset.pair); render(); };
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' '){ e.preventDefault(); pick(); } });
  });
  const notes = [TEXT.zones];
  if (result.pairs.some(p => p.junctionsInPrimers.length)) notes.push(`*: ${TEXT.spans}`);
  if (last.spec){
    notes.push(TEXT.sorted, TEXT.specificPairs(last.spec.results.filter(r => r.specific).length, result.pairs.length));
  }
  $('note').textContent = notes.join(' ');
  $('note').hidden = false;
  $('map').innerHTML = mapSvg();
  $('spec').innerHTML = specPanel();
  $('copy').disabled = false;
  $('svg').disabled = false;
}

function specPanel(){
  if (!last.spec) return '';
  const s = last.spec.results[selected];
  const verdict = p => p.category === 'target' ? TEXT.onTarget
    : p.onTarget ? TEXT.variant
    : p.risk ? TEXT.risky : TEXT.tolerated;
  const rows = s.products.map(p => `<tr class="${p.risk ? 'is-risk' : ''}">
    <td class="cs-left pd-mono">${escape(p.id)}</td>
    <td class="cs-left">${escape(p.gene || '—')}</td>
    <td class="tool-lt">${num(p.size)}</td>
    <td>${p.left.mismatches} / ${p.right.mismatches}</td>
    <td>${p.left.endMismatches} / ${p.right.endMismatches}</td>
    <td>${escape(verdict(p))}${p.category === 'variant' && !p.onTarget ? ` (${escape(TEXT.variant)})` : ''}</td>
  </tr>`).join('');
  return `<h3 class="pd-h3">${escape(TEXT.specTitle(selected + 1))}</h3>
    <p class="cs-note">${escape(TEXT.specSummary(s.onTarget.length, s.offTarget.length, s.risky.length))}${s.truncated ? ' ' + escape(TEXT.truncated) : ''}</p>
    ${s.products.length
      ? `<div class="tool-table"><table class="pd-table pd-spec"><thead><tr>${TEXT.specHead.map((h, i) => `<th${i < 2 ? ' class="cs-left"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
      : `<p class="cs-note">${escape(TEXT.specNone)}</p>`}`;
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
  const {template, name, junctions, transcript, result} = last;
  const p = result.pairs[selected];
  const W = 760, L = 30, R = 730, H = 230;
  const length = template.length;
  const x = i => L + (i / Math.max(1, length - 1)) * (R - L);
  const lineY = 96;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}" font-size="12" role="img" aria-label="${escape(en ? 'Primer map' : 'プライマーの位置')}">`;
  s += `<rect width="${W}" height="${H}" fill="#fff"/>`;
  s += `<text x="${L}" y="34" fill="${INK}" font-weight="700">${escape(name)}</text>`;
  s += `<text x="${L}" y="52" fill="${MUTED}">${num(length)} ${TEXT.bp}${transcript ? ` · ${transcript.exons.length} ${en ? 'exons' : 'エキソン'}` : ''}</text>`;
  // the transcript, with its exons
  const bounds = [0, ...junctions.map(j => j + 1), length];
  for (let i = 0; i < bounds.length - 1; i++){
    const a = x(bounds[i]), b = x(bounds[i + 1] - 1);
    s += `<rect x="${a}" y="${lineY - 9}" width="${Math.max(1, b - a)}" height="18" fill="${i % 2 ? '#e0e0dd' : ZONE}" stroke="${MUTED}" stroke-width=".5"/>`;
  }
  s += `<line x1="${L}" y1="${lineY}" x2="${R}" y2="${lineY}" stroke="${INK}" stroke-width="1"/>`;
  for (const j of junctions){
    s += `<line x1="${x(j + 1)}" y1="${lineY - 13}" x2="${x(j + 1)}" y2="${lineY + 13}" stroke="${MUTED}" stroke-width="1"/>`;
  }
  s += `<text x="${L}" y="${lineY + 30}" fill="${MUTED}" font-size="11">1</text>`;
  s += `<text x="${R}" y="${lineY + 30}" fill="${MUTED}" font-size="11" text-anchor="end">${num(length)}</text>`;
  // primers, pointing 5'→3'
  const arrow = (from, to, y, label) => {
    const right = to >= from;
    let [a, b] = right ? [x(from), x(to)] : [x(to), x(from)];
    if (b - a < 18){ const c = (a + b) / 2; a = c - 9; b = c + 9; }
    const head = right ? `${b},${y} ${b - 7},${y - 4} ${b - 7},${y + 4}` : `${a},${y} ${a + 7},${y - 4} ${a + 7},${y + 4}`;
    return `<line x1="${right ? a : a + 6}" y1="${y}" x2="${right ? b - 6 : b}" y2="${y}" stroke="${INK}" stroke-width="3"/>`
      + `<polygon points="${head}" fill="${INK}"/>`
      + `<text x="${(a + b) / 2}" y="${y - 8}" text-anchor="middle" fill="${INK}" font-weight="700">${label}</text>`;
  };
  s += arrow(p.left.start, p.left.end, lineY - 22, 'F');
  s += arrow(p.right.end, p.right.start, lineY - 22, 'R');
  // the product
  const a = x(p.left.start), b = x(p.right.end);
  s += `<line x1="${a}" y1="${lineY + 46}" x2="${b}" y2="${lineY + 46}" stroke="${ACCENT}" stroke-width="2"/>`;
  s += `<line x1="${a}" y1="${lineY + 41}" x2="${a}" y2="${lineY + 51}" stroke="${ACCENT}" stroke-width="2"/>`;
  s += `<line x1="${b}" y1="${lineY + 41}" x2="${b}" y2="${lineY + 51}" stroke="${ACCENT}" stroke-width="2"/>`;
  s += `<text x="${(a + b) / 2}" y="${lineY + 38}" text-anchor="middle" fill="${ACCENT}" font-weight="700">${num(p.productSize)} ${TEXT.bp}</text>`;
  if (p.junctions.length){
    const text = en
      ? `${p.junctions.length} exon junction${p.junctions.length === 1 ? '' : 's'} inside the product`
      : `産物の中にエキソンの区切りが${p.junctions.length}か所`;
    s += `<text x="${(a + b) / 2}" y="${lineY + 68}" text-anchor="middle" fill="${MUTED}">${escape(text)}</text>`;
  }
  // scale bar
  const bar = niceLength(length);
  s += `<line x1="${R - (x(bar) - x(0))}" y1="${H - 12}" x2="${R}" y2="${H - 12}" stroke="${INK}"/>`;
  s += `<text x="${R}" y="${H - 18}" text-anchor="end" fill="${MUTED}" font-size="11">${num(bar)} ${TEXT.bp}</text>`;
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
  const {result, name, spec, settings: s} = last;
  const lines = [TEXT.copyHead.join('\t')];
  result.pairs.forEach((p, i) => lines.push([
    i + 1,
    p.left.sequence, p.left.length, p.left.tm.toFixed(2), p.left.gc.toFixed(1), `${p.left.start + 1}–${p.left.end + 1}`,
    p.right.sequence, p.right.length, p.right.tm.toFixed(2), p.right.gc.toFixed(1), `${p.right.start + 1}–${p.right.end + 1}`,
    p.productSize, p.junctions.length, p.junctionsInPrimers.length ? TEXT.yes : TEXT.no,
    spec ? spec.results[i].risky.length : TEXT.notChecked,
    spec ? spec.results[i].offTarget.length - spec.results[i].risky.length : TEXT.notChecked,
    p.penalty.toFixed(3),
  ].join('\t')));
  if (spec){
    const s0 = spec.results[selected];
    if (s0.products.length){
      lines.push('', TEXT.specTitle(selected + 1), TEXT.specHead.join('\t'));
      for (const p of s0.products){
        lines.push([p.id, p.gene, p.size, `${p.left.mismatches} / ${p.right.mismatches}`,
          `${p.left.endMismatches} / ${p.right.endMismatches}`,
          p.category === 'target' ? TEXT.onTarget : p.onTarget ? TEXT.variant : p.risk ? TEXT.risky : TEXT.tolerated].join('\t'));
      }
    }
  }
  lines.push('', TEXT.source(name), TEXT.footer(root.dataset.version, root.dataset.url, today(), s, spec));
  copyText(lines.join('\n'), $('copy'));
};

$('svg').onclick = () => {
  const blob = new Blob([mapSvg()], {type: 'image/svg+xml'});
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'qPCR-primers.svg';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

/* ---------- Citation ---------- */
document.querySelectorAll('[data-today]').forEach(el => { el.textContent = today(); });
document.querySelectorAll('[data-copy]').forEach(button => button.addEventListener('click', () => {
  copyText(document.getElementById(button.dataset.copy).textContent.trim(), button);
}));

/* ---------- Controls ---------- */
document.querySelectorAll('input[name=qpcr-source], input[name=qpcr-reference]').forEach(el => el.addEventListener('change', updateForm));
$('file').addEventListener('change', async () => {
  const file = $('file').files[0];
  if (file) $('fasta').value = await file.text();
  $('file').value = '';
});
$('ref-file').addEventListener('change', async () => {
  const file = $('ref-file').files[0];
  $('ref-file').value = '';
  if (!file) return;
  try {
    await loadFromFile(file);
  } catch {
    $('ref-status').textContent = TEXT.refFailed;
  }
});
$('ref-load').onclick = async () => {
  $('ref-load').disabled = true;
  try {
    await loadFromEnsembl(CDNA_FILES[0]);
  } catch {
    progress(null);
    $('ref-status').textContent = TEXT.refFailed;
  } finally {
    $('ref-load').disabled = false;
  }
};
$('transcript').addEventListener('change', run);
$('reset').onclick = resetConditions;
$('run').onclick = run;
$('sample').onclick = () => {
  document.querySelector('input[name=qpcr-source][value=ath]').checked = true;
  $('gene').value = 'AT2G33600';
  $('transcript').dataset.gene = '';
  $('junction').value = 'flank';
  updateForm();
  run();
};
$('clear').onclick = () => {
  ['gene', 'fasta', 'junctions'].forEach(id => { $(id).value = ''; });
  $('transcript').dataset.gene = '';
  $('transcript-box').hidden = true;
  last = null;
  $('map').innerHTML = `<p class="tool-empty pd-empty">${en ? 'Enter a gene ID or a sequence, then press “Design” to see where the primers lie.' : '遺伝子のIDか配列を入れて「設計する」を押すと、ここにプライマーの位置が表示されます。'}</p>`;
  $('table').innerHTML = '';
  $('spec').innerHTML = '';
  $('note').hidden = true;
  $('format').textContent = '';
  $('message').textContent = '';
  $('copy').disabled = true;
  $('svg').disabled = true;
};
$('gene').addEventListener('keydown', e => { if (e.key === 'Enter') run(); });

// Use the reference kept from an earlier visit, without fetching anything.
(async () => {
  const saved = unpackReference(await kept(CDNA_FILES[0].url));
  if (saved) reference = saved;
  showReference();
})();
updateForm();
