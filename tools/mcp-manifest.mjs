import { readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { manifest } from '../functions/mcp.mjs';

const file = new URL('../public/mcp-manifest.json', import.meta.url);
const desktop = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
const contract = manifest();
if (contract.version !== desktop.version) throw Error('Align the desktop and Functions package versions before syncing MCP.');
if (process.argv.includes('--write')) {
  await writeFile(file, JSON.stringify(contract, null, 2) + '\n');
} else if (!isDeepStrictEqual(contract, JSON.parse(await readFile(file)))) {
  throw Error('The bundled MCP manifest is out of date. Run npm run mcp:sync in the full workspace.');
}
