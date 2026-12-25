// keeps the engine that the published site uses, packed once for each encoding that browsers know.
// usage: node mirror.mjs <folder>. nginx serves <folder>/<encoding>/engine/<id>/<file>.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const folder = path.resolve(process.argv[2]);
const pinned = process.env.MIRROR_PIN || 'https://raw.githubusercontent.com/IndAlok/rzweb/main/engine.json';
const near = name => fileURLToPath(new URL(name, import.meta.url));
const kept = 5;

const { constants } = zlib;
const packers = {
  plain: async data => data,
  gzip: data => promisify(zlib.gzip)(data, { level: 9 }),
  br: data => promisify(zlib.brotliCompress)(data, { params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
  // browsers refuse a window above 8 MiB.
  zstd: data => promisify(zlib.zstdCompress)(data, { params: { [constants.ZSTD_c_compressionLevel]: 22, [constants.ZSTD_c_windowLog]: 23 } }),
};
const unpackers = { plain: packers.plain, gzip: promisify(zlib.gunzip), br: promisify(zlib.brotliDecompress), zstd: promisify(zlib.zstdDecompress) };

const exists = name => stat(name).then(() => true, () => false);
const place = (encoding, id = '') => path.join(folder, encoding, 'engine', id);

// only the digest comes from outside. where the engine lies is part of this release.
async function wanted() {
  const response = await fetch(pinned, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (response.status === 404) return {};
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${pinned}`);
  const { manifest } = JSON.parse(await response.text());
  if (manifest && !/^[0-9a-f]{64}$/.test(manifest)) throw new Error(`${pinned} names no digest.`);
  const { url } = JSON.parse(await readFile(near('../engine.json'), 'utf8'));
  return { url, manifest };
}

// the installer of the local server checks every file against the manifest.
async function load(pin, work) {
  await writeFile(path.join(work, 'engine.json'), JSON.stringify(pin));
  await promisify(execFile)(process.execPath, [near('../mcp/dist/fetchEngine.js'), path.join(work, 'engine.json')], { env: { HOME: work } });
  return path.join(work, '.rzweb', 'engine', pin.manifest.slice(0, 16));
}

async function pack(source, id, work) {
  const sizes = {};
  for (const name of await readdir(source)) {
    const data = await readFile(path.join(source, name));
    const digest = bytes => createHash('sha256').update(bytes).digest('hex');
    for (const [encoding, run] of Object.entries(packers)) {
      const packed = await run(data);
      if (digest(await unpackers[encoding](packed)) !== digest(data)) throw new Error(`${name} was damaged by ${encoding}.`);
      await mkdir(path.join(work, encoding), { recursive: true });
      await writeFile(path.join(work, encoding, name), packed);
      sizes[encoding] = (sizes[encoding] ?? 0) + packed.length;
    }
  }
  for (const encoding of Object.keys(packers)) {
    await mkdir(place(encoding), { recursive: true });
    await rm(place(encoding, id), { recursive: true, force: true });
    await rename(path.join(work, encoding), place(encoding, id));
  }
  return Object.entries(sizes).map(([encoding, bytes]) => `${encoding} ${(bytes / 2 ** 20).toFixed(1)} MiB`).join(', ');
}

async function forget() {
  const ids = await Promise.all((await readdir(place('plain'))).map(async id => ({ id, at: (await stat(place('plain', id))).mtimeMs })));
  for (const { id } of ids.sort((a, b) => b.at - a.at).slice(kept)) {
    for (const encoding of Object.keys(packers)) await rm(place(encoding, id), { recursive: true, force: true });
    console.log('removed the engine ' + id);
  }
}

async function copy() {
  // what an interrupted run left behind.
  for (const name of await readdir(folder)) if (name.startsWith('.work-')) await rm(path.join(folder, name), { recursive: true });
  const pin = await wanted();
  const id = pin.manifest?.slice(0, 16);
  if (!id) return console.log('the site pins no engine yet.');
  if ((await Promise.all(Object.keys(packers).map(encoding => exists(place(encoding, id))))).every(Boolean)) return;
  const work = await mkdtemp(path.join(folder, '.work-'));
  try {
    console.log(`new engine ${id}: ` + await pack(await load(pin, work), id, work));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  await forget();
}

await copy().catch(error => {
  console.error('the engine could not be copied: ' + (error.stderr || error.message).trim());
  process.exitCode = 1;
});
