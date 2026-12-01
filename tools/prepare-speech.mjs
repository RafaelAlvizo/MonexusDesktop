import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

const root = fileURLToPath(new URL('../public/speech/', import.meta.url));
const assets = JSON.parse(await readFile(new URL('./speech-assets.json', import.meta.url), 'utf8'));
const digest = (data) => createHash('sha256').update(data).digest('hex');
async function prepare([name, url, hash]) {
  const path = join(root, name);
  try {
    if (digest(await readFile(path)) === hash) return;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  await mkdir(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID();
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const data = Buffer.from(await response.arrayBuffer());
        if (digest(data) !== hash) throw new Error('SHA-256 mismatch');
        await writeFile(temporary, data);
        await rename(temporary, path);
        return;
      } catch (e) {
        if (attempt === 3) throw new Error('Could not prepare ' + name + ': ' + e.message);
      }
    }
  } finally {
    await rm(temporary, { force: true });
  }
}
await Promise.all(assets.map(prepare));
