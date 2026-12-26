#!/usr/bin/env node
// installs the engine that engine.json pins, the one the site uses.
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineRoot } from './engineFolder.js';
import { move } from './move.js';
import { inventoryFile, inventoryText, parseInventory } from './runtimeInventory.js';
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

async function download(from: string, name: string): Promise<Uint8Array> {
  const response = await fetch(`${from}/${name}`, { redirect: 'error' }).catch((error: Error) => {
    throw new Error(`Could not download ${name} from ${from}: ${(error.cause as Error)?.message ?? error.message}`);
  });
  if (!response.ok) throw new Error(`Could not download ${name} from ${from}: HTTP ${response.status}`, { cause: response.status });
  return new Uint8Array(await response.arrayBuffer());
}

async function install(places: string[], digest: string): Promise<string> {
  const root = engineRoot(), id = digest.slice(0, 16), folder = path.join(root, id);
  if (await complete(folder, digest)) return 'The engine is already in ' + folder;
  // the next place is asked when a file of the one before is missing or not the right one.
  const load = async (name: string, check: (data: Uint8Array) => void = () => {}) => {
    let failure: unknown;
    for (const place of places) {
      try {
        const data = await download(`${place}/${id}`, name);
        check(data);
        return data;
      } catch (error) {
        failure ??= error;
      }
    }
    throw failure;
  };
  const temporary = path.join(root, id + '.' + randomUUID());
  await fs.mkdir(temporary, { recursive: true });
  try {
    const raw = await load('manifest.json', data => { checkedManifest(data, digest); });
    const manifest = checkedManifest(raw, digest);
    await fs.writeFile(path.join(temporary, 'manifest.json'), raw);
    for (const file of runtimeFiles) {
      console.log(`${file}, ${Math.ceil(manifest.assets[file].bytes / 2 ** 20)} MiB`);
      await fs.writeFile(path.join(temporary, file), await load(file, data => checkAsset(manifest, file, data.length, sha256(data))));
    }
    await fs.writeFile(path.join(temporary, 'LICENSES.txt'), await load('LICENSES.txt'));
    const report = await load(inventoryFile, data => { parseInventory(inventoryText(data), manifest, digest); }).catch((error: Error) => {
      if (error.cause !== 404) throw error;
      console.log('This engine comes without a report of its comparison with native Rizin.');
    });
    if (report) await fs.writeFile(path.join(temporary, inventoryFile), report);
    // only an incomplete folder can be there.
    await fs.rm(folder, { recursive: true, force: true });
    await move(temporary, folder, 60000);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
  return 'Installed the engine in ' + folder;
}

async function main() {
  const read = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'));
  const root = (name: string) => read(fileURLToPath(new URL('../../' + name, import.meta.url)));
  const [, , pin] = process.argv;
  const { url, manifest, mirror }: { url: string; manifest: string; mirror?: string } = pin
    ? await read(pin) : { ...await root('engine.json'), mirror: (await root('online.json')).url + '/engine' };
  if (!/^[0-9a-f]{64}$/.test(manifest)) {
    throw new Error('engine.json names no engine yet. Build one with rzwasi and set RZWEB_WASM_DIR to its folder.');
  }
  console.log(await install(mirror ? [url, mirror] : [url], manifest));
  await atomicWrite(path.join(engineRoot(), 'current.json'), JSON.stringify({ manifest }));
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
