#!/usr/bin/env node
// installs the engine that engine.json pins, the one the site uses.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineRoot } from './engineFolder.js';
import { move } from './move.js';
import { checkAsset, parseManifest, runtimeFiles } from './runtimeManifest.js';
import { atomicWrite } from './store.js';

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

function checkedManifest(data: Uint8Array, digest: string) {
  if (sha256(data) !== digest) throw new Error('manifest.json is not the one that engine.json names.');
  return parseManifest(new TextDecoder().decode(data));
}

async function complete(folder: string, digest: string): Promise<boolean> {
  try {
    const manifest = checkedManifest(await fs.readFile(path.join(folder, 'manifest.json')), digest);
    for (const file of runtimeFiles) {
      const data = await fs.readFile(path.join(folder, file));
      checkAsset(manifest, file, data.length, sha256(data));
    }
    return true;
  } catch {
    return false;
  }
}

async function install(url: string, digest: string): Promise<string> {
  const root = engineRoot(), id = digest.slice(0, 16), folder = path.join(root, id);
  if (await complete(folder, digest)) return 'The engine is already in ' + folder;
  const download = async (name: string) => {
    const response = await fetch(`${url}/${id}/${name}`, { redirect: 'error' }).catch((error: Error) => {
      throw new Error(`Could not download ${name} from ${url}/${id}: ${(error.cause as Error)?.message ?? error.message}`);
    });
    if (!response.ok) throw new Error(`Could not download ${name} from ${url}/${id}: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  };
  const temporary = path.join(root, id + '.' + randomUUID());
  await fs.mkdir(temporary, { recursive: true });
  try {
    const raw = await download('manifest.json');
    const manifest = checkedManifest(raw, digest);
    await fs.writeFile(path.join(temporary, 'manifest.json'), raw);
    for (const file of runtimeFiles) {
      console.log(`${file}, ${Math.ceil(manifest.assets[file].bytes / 2 ** 20)} MiB`);
      const data = await download(file);
      checkAsset(manifest, file, data.length, sha256(data));
      await fs.writeFile(path.join(temporary, file), data);
    }
    await fs.writeFile(path.join(temporary, 'LICENSES.txt'), await download('LICENSES.txt'));
    // only an incomplete folder can be there.
    await fs.rm(folder, { recursive: true, force: true });
    await move(temporary, folder, 60000);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
  return 'Installed the engine in ' + folder;
}

async function main() {
  const pin = process.argv[2] ?? fileURLToPath(new URL('../../engine.json', import.meta.url));
  const { url, manifest } = JSON.parse(await fs.readFile(pin, 'utf8')) as { url: string; manifest: string };
  if (!/^[0-9a-f]{64}$/.test(manifest)) {
    throw new Error('engine.json names no engine yet. Build one with rzwasi and set RZWEB_WASM_DIR to its folder.');
  }
  console.log(await install(url, manifest));
  await atomicWrite(path.join(engineRoot(), 'current.json'), JSON.stringify({ manifest }));
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
