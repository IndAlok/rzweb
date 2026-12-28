import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const root = fileURLToPath(new URL('../..', import.meta.url));
const digest = data => createHash('sha256').update(data).digest('hex');
const unpack = { plain: data => data, gzip: zlib.gunzipSync, br: zlib.brotliDecompressSync, zstd: zlib.zstdDecompressSync };

test('the copy follows the pinned engine, in every encoding', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'mirror-'));
  const site = {};
  const host = createServer((request, response) => {
    const body = site[request.url];
    response.writeHead(body === undefined ? 404 : 200).end(body);
  }).listen(0, '127.0.0.1');
  await once(host, 'listening');
  t.after(async () => { host.close(); await rm(home, { recursive: true, force: true }); });
  const address = `http://127.0.0.1:${host.address().port}`;

  await mkdir(path.join(home, 'server'));
  await cp(path.join(root, 'server/mirror.mjs'), path.join(home, 'server/mirror.mjs'));
  await symlink(path.join(root, 'mcp'), path.join(home, 'mcp'));
  await writeFile(path.join(home, 'engine.json'), JSON.stringify({ url: address + '/engine', manifest: '' }));

  const folder = path.join(home, 'copy');
  await mkdir(folder);
  const run = () => new Promise(resolve => execFile(process.execPath, [path.join(home, 'server/mirror.mjs'), folder],
    { env: { ...process.env, MIRROR_PIN: address + '/engine.json' } },
    (error, out, err) => resolve({ code: error?.code ?? 0, text: (out + err).trim() })));
  const signature = number => `names ${number}`;
  const publish = number => {
    const files = { 'rizin.js': `runtime(${number})`, 'rizin.wasm': 'module '.repeat(1e5) + number };
    const assets = Object.fromEntries(Object.entries(files).map(([name, data]) => [name, { bytes: data.length, sha256: digest(data) }]));
    files['manifest.json'] = JSON.stringify({ version: '1', source: '0'.repeat(40), variant: 'stock', assets,
      later: Object.fromEntries([0, number].map(at => [`sigdb/elf/x86/64/${at}.sig`, { bytes: signature(at).length, sha256: digest(signature(at)) }])) });
    for (const at of [0, number]) site['/engine/data/' + digest(signature(at))] = signature(at);
    files['LICENSES.txt'] = 'terms';
    const manifest = digest(files['manifest.json']), id = manifest.slice(0, 16);
    files['inventory.bin'] = JSON.stringify({ schema: 1, version: '1', source: '0'.repeat(40), variant: 'stock', build: manifest, fixtures: {},
      items: { 'command/s': { family: 's', interface: 'session', status: 'unverified', reason: 'No example' } },
      coverage: { 'session/s': { verified: 0, partial: 0, unverified: 1, unsupported: 0, regression: 0, applicable: 1 } } });
    for (const [name, data] of Object.entries(files)) site[`/engine/${id}/${name}`] = data;
    site['/engine.json'] = JSON.stringify({ url: 'http://elsewhere.test', manifest });
    return { id, files };
  };
  const kept = async (encoding = 'plain') => (await readdir(path.join(folder, encoding, 'engine')).catch(() => [])).filter(name => name !== 'data').sort();
  const signatures = async numbers => {
    const data = path.join(folder, 'plain/engine/data');
    assert.deepEqual((await readdir(data)).sort(), numbers.map(at => digest(signature(at))).sort());
    for (const at of numbers) {
      const name = path.join(data, digest(signature(at)));
      assert.equal(await readFile(name, 'utf8'), signature(at));
      assert.equal((await stat(name)).mode & 0o777, 0o644);
    }
  };

  assert.deepEqual(await run(), { code: 0, text: 'the site pins no engine yet.' });
  site['/engine.json'] = '{"manifest":""}';
  assert.deepEqual(await run(), { code: 0, text: 'the site pins no engine yet.' });
  assert.deepEqual(await readdir(folder), []);

  const { id, files } = publish(1);
  await mkdir(path.join(folder, '.work-old/br'), { recursive: true });
  assert.match((await run()).text, new RegExp(`^new engine ${id}: plain .* MiB, gzip .* MiB, br .* MiB, zstd .* MiB$`));
  assert.deepEqual((await readdir(folder)).sort(), [...Object.keys(unpack), 'pinned'].sort());
  for (const [encoding, open] of Object.entries(unpack)) {
    for (const [name, data] of Object.entries(files)) {
      assert.equal(open(await readFile(path.join(folder, encoding, 'engine', id, name))).toString(), data, encoding + ' ' + name);
    }
  }
  assert.deepEqual(await run(), { code: 0, text: '' });
  await signatures([0, 1]);

  const broken = publish(2);
  site[`/engine/${broken.id}/rizin.wasm`] = 'module '.repeat(1e5) + 3;
  const failed = await run();
  assert.equal(failed.code, 1);
  assert.equal(failed.text, 'the engine could not be copied: The engine file rizin.wasm does not match its hash.');
  assert.deepEqual([await kept(), (await readdir(folder)).filter(name => name.startsWith('.'))], [[id], []]);
  site['/engine.json'] = 'nonsense';
  assert.match((await run()).text, /^the engine could not be copied: .*JSON/);

  const named = () => readFile(path.join(folder, 'pinned'), 'utf8').catch(() => undefined);
  assert.equal((await named()).slice(0, 16), id);
  const later = [];
  for (let number = 3; number < 8; number++) {
    later.push(publish(number).id);
    assert.equal((await run()).code, 0);
  }
  for (const encoding of Object.keys(unpack)) assert.deepEqual(await kept(encoding), [...later].sort());
  assert.equal((await named()).slice(0, 16), later.at(-1));
  site['/engine.json'] = '{"manifest":""}';
  assert.equal((await run()).code, 0);
  assert.equal(await named(), undefined);
  await signatures([0, 3, 4, 5, 6, 7]);
});

test('packing a small file takes little memory', async t => {
  const home = await mkdtemp(path.join(tmpdir(), 'mirror-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  await mkdir(path.join(home, 'engine'));
  await writeFile(path.join(home, 'engine/rizin.js'), 'runtime();'.repeat(1e4));
  const peak = 'data:text/javascript,process.on("exit",()=>console.log("peak",process.resourceUsage().maxRSS>>10))';
  for (const encoding of ['gzip', 'br', 'zstd']) {
    const { stdout } = await promisify(execFile)(process.execPath,
      ['--import', peak, path.join(root, 'server/mirror.mjs'), home, encoding, path.join(home, 'engine'), path.join(home, encoding)]);
    const [, used] = stdout.match(/^peak (\d+)$/m);
    assert.ok(Number(used) < 400, `${encoding} took ${used} MiB`);
  }
});
