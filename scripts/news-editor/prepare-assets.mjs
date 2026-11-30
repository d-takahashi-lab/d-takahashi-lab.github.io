// Before a build: copies photos uploaded in the local editor into the site and removes news photos no
// published article uses any more.
import { readFile, mkdir, copyFile, readdir, unlink, access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { imagesOf } from './model.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const records = JSON.parse(await readFile(join(root, 'src/data/news.json'), 'utf8'));
const output = join(root, 'site-public/images/news');
await mkdir(output, { recursive: true });

const imageName = /^[a-z0-9-]+\.(jpg|png|webp|gif)$/;
const needed = new Set(records
  .filter((n) => n.status === 'published')
  .flatMap((n) => imagesOf(n).map((i) => i.src.split('/').pop())));

for (const name of needed) {
  if (!imageName.test(name)) throw Error('Invalid news image name');
  const original = join(root, '.news-editor/uploads', name);
  const destination = join(output, name);
  try {
    await access(original);
    await copyFile(original, destination);
  } catch (e) {
    // Not uploaded locally: the photo must already be in the site (committed from /admin/).
    if (e.code !== 'ENOENT') throw e;
    await access(destination);
  }
}

for (const entry of await readdir(output, { withFileTypes: true })) {
  if (entry.isFile() && imageName.test(entry.name) && !needed.has(entry.name)) await unlink(join(output, entry.name));
}
