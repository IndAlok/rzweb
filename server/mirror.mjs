// keeps the engine the published site uses, packed once per browser encoding.
// usage: node mirror.mjs <folder>. nginx serves <folder>/<encoding>/engine/<id>/<file>. signatures are shared in
// <folder>/plain/engine/data. <folder>/pinned has the digest for server/follow.sh.
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const folder = path.resolve(process.argv[2]);
const pinnedAt = process.env.MIRROR_PIN || 'https://raw.githubusercontent.com/IndAlok/rzweb/main/engine.json';
const near = name => fileURLToPath(new URL(name, import.meta.url));
const kept = 5;

const { constants } = zlib;
const packers = {
  plain: async data => data,
  gzip: data => promisify(zlib.gzip)(data, { level: 9 }),
  br: data => promisify(zlib.brotliCompress)(data, { params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
  // browsers refuse a window above 8 MiB.
  // without the size zstd prepares for the largest possible file, using 700 MiB.
  zstd: data => promisify(zlib.zstdCompress)(data, { pledgedSrcSize: data.length, params: { [constants.ZSTD_c_compressionLevel]: 22, [constants.ZSTD_c_windowLog]: 23 } }),
};
const unpackers = { plain: packers.plain, gzip: promisify(zlib.gunzip), br: promisify(zlib.brotliDecompress), zstd: promisify(zlib.zstdDecompress) };

const exists = name => stat(name).then(() => true, () => false);
const place = (encoding, id = '') => path.join(folder, encoding, 'engine', id);
const shared = place('plain', 'data');

// only the digest comes from outside. the engine's address is fixed by this release.
async function wanted() {
  const response = await fetch(pinnedAt, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (response.status === 404) return {};
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${pinnedAt}`);
  const { manifest } = JSON.parse(await response.text());
  if (manifest && !/^[0-9a-f]{64}$/.test(manifest)) throw new Error(`${pinnedAt} names no digest.`);
  const { url } = JSON.parse(await readFile(near('../engine.json'), 'utf8'));
  return { url, manifest };
}

async function load(pin, work) {
  await writeFile(path.join(work, 'engine.json'), JSON.stringify(pin));
  await mkdir(shared, { recursive: true });
  await mkdir(path.join(work, '.rzweb/engine'), { recursive: true });
  await symlink(shared, path.join(work, '.rzweb/engine/data'));
  await promisify(execFile)(process.execPath, [near('../mcp/dist/fetchEngine.js'), path.join(work, 'engine.json')], { env: { HOME: work } });
  for (const name of await readdir(shared)) await chmod(path.join(shared, name), 0o644);
  return path.join(work, '.rzweb', 'engine', pin.manifest.slice(0, 16));
}

// one process per pack, as the packer's memory is only freed when it exits.
async function pack(encoding, source, target) {
  let size = 0;
  await mkdir(target);
  for (const name of await readdir(source)) {
    const data = await readFile(path.join(source, name));
    const packed = await packers[encoding](data);
    if (!data.equals(await unpackers[encoding](packed))) throw new Error(`${name} was damaged by ${encoding}.`);
    await writeFile(path.join(target, name), packed);
    size += packed.length;
  }
  console.log(`${encoding} ${(size / 2 ** 20).toFixed(1)} MiB`);
}

async function forget() {
  const names = (await readdir(place('plain'))).filter(name => name !== 'data');
  const ids = await Promise.all(names.map(async id => ({ id, at: (await stat(place('plain', id))).mtimeMs })));
  for (const { id } of ids.sort((a, b) => b.at - a.at).slice(kept)) {
    for (const encoding of Object.keys(packers)) await rm(place(encoding, id), { recursive: true, force: true });
    console.log('removed the engine ' + id);
  }
  const used = new Set();
  for (const { id } of ids.slice(0, kept)) {
    const { later = {} } = JSON.parse(await readFile(path.join(place('plain', id), 'manifest.json'), 'utf8'));
    for (const { sha256 } of Object.values(later)) used.add(sha256);
  }
  for (const name of await readdir(shared)) if (!used.has(name)) await rm(path.join(shared, name));
}

async function copy() {
  for (const name of await readdir(folder)) if (name.startsWith('.work-')) await rm(path.join(folder, name), { recursive: true });
  const pin = await wanted();
  const id = pin.manifest?.slice(0, 16);
  const pinned = path.join(folder, 'pinned');
  if (!id) {
    await rm(pinned, { force: true });
    return console.log('the site pins no engine yet.');
  }
  if (!(await Promise.all(Object.keys(packers).map(encoding => exists(place(encoding, id))))).every(Boolean)) await fetchEngine(pin, id);
  await writeFile(pinned, pin.manifest);
}

async function fetchEngine(pin, id) {
  const work = await mkdtemp(path.join(folder, '.work-'));
  try {
    const source = await load(pin, work);
    const sizes = [];
    for (const encoding of Object.keys(packers)) {
      const { stdout } = await promisify(execFile)(process.execPath, [near('mirror.mjs'), folder, encoding, source, path.join(work, encoding)]);
      sizes.push(stdout.trim());
    }
    for (const encoding of Object.keys(packers)) {
      await mkdir(place(encoding), { recursive: true });
      await rm(place(encoding, id), { recursive: true, force: true });
      await rename(path.join(work, encoding), place(encoding, id));
    }
    console.log(`new engine ${id}: ${sizes.join(', ')}`);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  await forget();
}

const [encoding, source, target] = process.argv.slice(3);
await (encoding ? pack(encoding, source, target) : copy()).catch(error => {
  const said = (error.stderr || error.message).trim();
  console.error(encoding ? said : 'the engine could not be copied: ' + said);
  process.exitCode = 1;
});
