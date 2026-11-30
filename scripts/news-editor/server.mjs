// Local news editor (npm run news): serves index.html at 127.0.0.1 and writes news.json directly.
// Saves need the per-run token, so other pages and other machines cannot use the API.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { spawn } from 'node:child_process';
import { validateArticle, replaceArticle, withImages, imageExtension, MAX_IMAGE_BYTES } from './model.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const newsFile = join(root, 'src/data/news.json');
const workDir = join(root, '.news-editor');
const draftsFile = join(workDir, 'drafts.json');
const uploads = join(workDir, 'uploads');
const port = Number(process.env.NEWS_EDITOR_PORT || 4322);
const origin = `http://127.0.0.1:${port}`;
const token = randomBytes(32).toString('hex');
const hash = (s) => createHash('sha256').update(s).digest('hex');
const imagePath = /^\/images\/news\/[a-z0-9-]+\.(jpg|png|webp|gif)$/;
const imageTypes = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

let saving = false;
let building = false;
let build = { state: 'idle', message: '' };

// Published articles plus local drafts. The version changes whenever either file changes.
async function readRecords() {
  const raw = await readFile(newsFile, 'utf8');
  let draftRaw = '[]';
  try {
    draftRaw = await readFile(draftsFile, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const published = JSON.parse(raw).filter((n) => n.status === 'published').map(withImages);
  const drafts = JSON.parse(draftRaw).map(withImages);
  let records = [...published];
  for (const draft of drafts) records = replaceArticle(records, draft);
  return { published, drafts, records, version: hash(raw + '\n' + draftRaw) };
}

// Write to a temporary file and rename, so a crash never leaves half a file.
async function writeAtomic(path, value) {
  await mkdir(workDir, { recursive: true });
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  await rename(temporary, path);
}

function send(res, status, value, type = 'application/json') {
  res.writeHead(status, {
    'Content-Type': type + '; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
  });
  res.end(type === 'application/json' ? JSON.stringify(value) : value);
}

async function readBody(req) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > 12000000) throw Error('ファイルは8MB以下にしてください。');
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString());
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, env: { ...process.env, ASTRO_TELEMETRY_DISABLED: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    const collect = (d) => { log = (log + d.toString()).slice(-12000); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(log) : reject(Error(log))));
  });
}

async function saveArticle(req, res) {
  if (saving || building) return send(res, 409, { error: '処理中です。完了を待ってから保存してください。' });
  saving = true;
  try {
    const data = await readBody(req);
    const old = await readRecords();
    if (data.version !== old.version) return send(res, 409, { error: '別の画面で更新されています。未保存の記事をコピーしてから、一覧を再読み込みしてください。' });
    const article = validateArticle(data.article);
    const backups = join(workDir, 'backups');
    await mkdir(backups, { recursive: true });
    await writeFile(join(backups, Date.now() + '-' + randomUUID() + '.json'), JSON.stringify({ news: old.published, drafts: old.drafts }), { flag: 'wx' });
    if (article.status === 'draft') {
      await writeAtomic(draftsFile, replaceArticle(old.drafts, article));
    } else {
      await writeAtomic(newsFile, replaceArticle(old.published, article));
      await writeAtomic(draftsFile, old.drafts.filter((n) => n.id !== article.id));
    }
    const saved = await readRecords();
    send(res, 200, { records: saved.records, version: saved.version, id: article.id });
  } finally {
    saving = false;
  }
}

async function saveImage(req, res) {
  const data = await readBody(req);
  const bytes = Buffer.from(String(data.base64 || ''), 'base64');
  if (bytes.length > MAX_IMAGE_BYTES || bytes.length < 12) throw Error('写真は8MB以下のJPEG・PNG・WebP・GIFを選んでください。');
  const extension = imageExtension(bytes);
  if (!extension) throw Error('JPEG・PNG・WebP・GIFを選んでください。');
  const name = randomUUID() + '.' + extension;
  await mkdir(uploads, { recursive: true });
  await writeFile(join(uploads, name), bytes, { flag: 'wx' });
  send(res, 200, { path: 'images/news/' + name });
}

// Runs check, asset preparation and build in the background; the editor polls /api/build.
function startBuild(res) {
  if (building || saving) return send(res, 409, { error: '処理中です。' });
  building = true;
  build = { state: 'running', message: 'サイトを生成しています…' };
  send(res, 202, build);
  (async () => {
    try {
      const astro = join(root, 'node_modules/astro/bin/astro.mjs');
      await run(process.execPath, [astro, 'check']);
      await run(process.execPath, [join(root, 'scripts/news-editor/prepare-assets.mjs')]);
      await run(process.execPath, [join(root, 'scripts/news-editor/package-admin.mjs')]);
      await run(process.execPath, [astro, 'build']);
      build = { state: 'done', message: 'プレビューに反映しました。GitHub Pagesへの公開はGitHubへのpush後です。' };
    } catch (e) {
      build = { state: 'error', message: e.message };
    } finally {
      building = false;
    }
  })();
}

// Photos are served from local uploads first, then from the site.
async function sendImage(res, pathname) {
  let bytes;
  try {
    bytes = await readFile(join(uploads, pathname.split('/').pop()));
  } catch {
    bytes = await readFile(join(root, 'site-public', pathname.slice(1)));
  }
  res.writeHead(200, { 'Content-Type': imageTypes[pathname.split('.').pop()], 'X-Content-Type-Options': 'nosniff' });
  res.end(bytes);
}

const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== `127.0.0.1:${port}`) return send(res, 403, { error: 'このMacのローカルアドレスから開いてください。' });
    if (!['GET', 'POST'].includes(req.method)) return send(res, 405, { error: 'Method not allowed' });
    if (req.method === 'POST') {
      const supplied = Buffer.from(String(req.headers['x-news-token'] || ''));
      const expected = Buffer.from(token);
      if (req.headers.origin !== origin || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        return send(res, 403, { error: '編集画面を再読み込みしてください。' });
      }
    }
    const route = req.method + ' ' + new URL(req.url, origin).pathname;
    const pathname = route.slice(route.indexOf(' ') + 1);

    if (route === 'GET /') {
      const html = (await readFile(new URL('./index.html', import.meta.url), 'utf8')).replace('%%TOKEN%%', token);
      return send(res, 200, html, 'text/html');
    }
    if (route === 'GET /api/news') {
      const { records, version } = await readRecords();
      return send(res, 200, { records, version });
    }
    if (route === 'GET /api/build') return send(res, 200, build);
    if (route === 'POST /api/save') return await saveArticle(req, res);
    if (route === 'POST /api/image') return await saveImage(req, res);
    if (route === 'POST /api/build') return startBuild(res);
    if (req.method === 'GET' && imagePath.test(pathname)) return await sendImage(res, pathname);
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    send(res, 400, { error: e.message || '保存できませんでした。' });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`News editor: ${origin}\nこのMac専用。GitHub Pagesに編集APIは公開されません。`));
server.on('error', (e) => {
  console.error(e.message);
  process.exitCode = 1;
});
