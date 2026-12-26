// npm run engine against a loopback host, and the server with the engine it leaves.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { openZip } from '../dist/containers/zip.js';
import { WasmEngine } from '../dist/engine.js';
import { FileBytes } from '../dist/fileBytes.js';
import { start } from './stdio.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const script = fileURLToPath(new URL('../dist/fetchEngine.js', import.meta.url));
const names = ['LICENSES.txt', 'manifest.json', 'rizin.js', 'rizin.wasm'];

test('the server runs the engine of the site after one command', { skip: !RZWEB_WASM_DIR || !sample, timeout: 300000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'rzweb-engine-'));
  const files = Object.fromEntries(await Promise.all(names.map(async name => [name, await readFile(join(RZWEB_WASM_DIR, name))])));
  const site = {}, requests = [];
  // the signatures of all engines lie in one folder.
  const later = [...new Set(Object.values(JSON.parse(files['manifest.json']).later ?? {}).map(({ sha256 }) => sha256))];
  for (const name of later) site['/engine/data/' + name] = await readFile(join(RZWEB_WASM_DIR, 'data', name));
  const publish = (change = {}) => {
    const now = { ...files, ...change };
    const digest = createHash('sha256').update(now['manifest.json']).digest('hex');
    for (const name of names) site[`/engine/${digest.slice(0, 16)}/${name}`] = now[name];
    return digest;
  };
  const host = createServer((request, response) => {
    requests.push(request.url);
    const body = site[request.url];
    if (typeof body === 'function') body(response);
    else if (typeof body === 'string') response.writeHead(302, { location: body }).end();
    else if (body) response.end(body);
    else response.writeHead(404).end();
  }).listen(0, '127.0.0.1');
  await once(host, 'listening');
  t.after(() => Promise.all([host.close(), rm(home, { recursive: true, force: true, maxRetries: 5 })]));
  const url = `http://127.0.0.1:${host.address().port}/engine`;
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  const fetchEngine = async (manifest, error, mirror) => {
    const pin = join(home, 'engine.json');
    await writeFile(pin, JSON.stringify({ url, manifest, mirror }));
    const { code, text } = await new Promise(resolve => execFile(process.execPath, [script, pin], { env },
      (failure, out, err) => resolve({ code: failure?.code ?? 0, text: out + err })));
    assert.equal(code, error ? 1 : 0, text);
    if (error) assert.match(text, error);
    assert.ok(!text.includes('    at '), text);
    return text;
  };
  const engines = join(home, '.rzweb', 'engine');
  const kept = async () => (await readdir(engines)).filter(name => name !== 'data').sort();
  const serve = () => start(t, [], { HOME: home, USERPROFILE: home, RZWEB_WASM_DIR: '', RZWEB_INVENTORY: '' });

  const none = await serve();
  assert.match((await none.call('context_create', { path: sample }, 'no-runtime')).message, /npm run engine/);
  await fetchEngine('', /engine\.json names no engine/);
  assert.deepEqual(requests, []);

  const digest = publish();
  await fetchEngine(digest);
  const { call } = await serve();
  await call('context_create', { path: sample });
  const { build, pinned } = await call('runtime_info');
  assert.deepEqual([build, pinned], [digest, true]);
  assert.deepEqual(await kept(), [digest.slice(0, 16), 'current.json'].sort());

  // a release that arrives damaged, moved or not at all leaves the working one in place.
  const next = { 'manifest.json': Buffer.concat([files['manifest.json'], Buffer.from('\n')]) };
  const damaged = Buffer.from(files['rizin.wasm']);
  damaged[damaged.length - 1] ^= 1;
  for (const [change, error] of [
    [{ 'rizin.wasm': damaged }, /rizin\.wasm/], [{ 'rizin.wasm': undefined }, /rizin\.wasm.*404/],
    [{ 'rizin.js': url + '/' + digest.slice(0, 16) + '/rizin.js' }, /rizin\.js/],
    [{ 'rizin.js': Buffer.concat([files['rizin.js'], Buffer.alloc(1)]) }, /rizin\.js/],
  ]) {
    await fetchEngine(publish({ ...next, ...change }), error);
    assert.deepEqual(await kept(), [digest.slice(0, 16), 'current.json'].sort());
    assert.equal((await (await serve()).call('runtime_info')).build, digest);
  }
  site[`/engine/${'0'.repeat(16)}/manifest.json`] = files['manifest.json'];
  await fetchEngine('0'.repeat(64), /manifest\.json/);

  // a file that was changed on this disk is refused, and the same command repairs it.
  await writeFile(join(engines, digest.slice(0, 16), 'rizin.wasm'), damaged);
  await (await serve()).call('context_create', { path: sample }, 'runtime-mismatch');
  await fetchEngine(digest);
  await (await serve()).call('context_create', { path: sample });
  requests.length = 0;
  assert.match(await fetchEngine(digest), /already/);
  assert.deepEqual(requests, []);

  // the report of another engine is refused, the right one comes along.
  const { version, variant, source, databases, sessionAbi } = JSON.parse(files['manifest.json']);
  const reported = { 'manifest.json': Buffer.concat([files['manifest.json'], Buffer.from('\n\n\n')]) };
  const reportFor = build => {
    const rows = [...databases.map(name => 'data/' + name), ...sessionAbi.functions.map(name => 'abi/' + name)];
    const counts = { verified: 0, partial: 0, unverified: rows.length, unsupported: 0, regression: 0, applicable: rows.length };
    return gzipSync(JSON.stringify({ schema: 1, version, variant, source, build, fixtures: {}, coverage: { 'session/x': counts },
      items: Object.fromEntries(rows.map(id => [id, { family: 'x', interface: 'session', status: 'unverified', reason: 'No example' }])) }));
  };
  const withReport = publish(reported);
  const place = `/engine/${withReport.slice(0, 16)}/inventory.bin`;
  site[place] = reportFor(digest);
  await fetchEngine(withReport, /does not identify this runtime/);
  site[place] = reportFor(withReport);
  assert.doesNotMatch(await fetchEngine(withReport), /without a report/);
  const own = await serve();
  assert.equal((await own.call('runtime_inventory', { query: 'abi/rzweb_load_project' })).items[0].reason, 'No example');
  await rm(join(engines, withReport.slice(0, 16)), { recursive: true });
  assert.match(await fetchEngine(digest), /already/);
  await (await serve()).call('runtime_inventory', {}, 'unavailable');

  const newer = publish(next);
  requests.length = 0;
  await fetchEngine(newer);
  assert.deepEqual(requests.filter(path => path.startsWith('/engine/data/')), []);
  // the second place has the same files, and they are checked too.
  const third = publish({ 'manifest.json': Buffer.concat([next['manifest.json'], Buffer.from('\n')]) });
  for (const name of names) {
    const path = `/engine/${third.slice(0, 16)}/${name}`;
    site['/second' + path] = site[path];
    if (name === 'rizin.js') site[path] = Buffer.from('moved');
    else delete site[path];
  }
  await fetchEngine(third, /404/);
  site[`/second/engine/${third.slice(0, 16)}/rizin.wasm`] = damaged;
  await fetchEngine(third, /404/, url.replace('/engine', '/second/engine'));
  site[`/second/engine/${third.slice(0, 16)}/rizin.wasm`] = files['rizin.wasm'];
  // a place that sends more than there is and does not end is left for the next one.
  site[`/engine/${third.slice(0, 16)}/manifest.json`] = response => response.write(Buffer.alloc(20 * 2 ** 20));
  site[`/engine/${third.slice(0, 16)}/rizin.wasm`] = response => response.write(Buffer.concat([files['rizin.wasm'], Buffer.alloc(1)]));
  await fetchEngine(third, undefined, url.replace('/engine', '/second/engine'));
  await fetchEngine(newer);
  assert.equal((await (await serve()).call('runtime_info')).build, newer);
  assert.deepEqual(await kept(), [digest, newer, third].map(name => name.slice(0, 16)).concat('current.json').sort());
});

test('signatures come with the engine, and one that is missing or damaged is named', { skip: !RZWEB_WASM_DIR || !sample, timeout: 60000 }, async t => {
  const { later } = JSON.parse(await readFile(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8'));
  const dir = await mkdtemp(join(tmpdir(), 'rzweb-engine-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await cp(RZWEB_WASM_DIR, dir, { recursive: true });
  const { call, client } = await start(t, ['--allow-raw'], { RZWEB_WASM_DIR: dir, RZWEB_INVENTORY: '' });
  const { context_id } = await call('context_create', { path: sample });
  const file = join(dir, 'data', later['sigdb/elf/x86/64/ubuntu-musl.sig'].sha256);
  const apply = async () => JSON.stringify(await client.callTool({ name: 'command', arguments: { context_id, command: 'aa;Fa x86/64/ubuntu-musl' } }));
  const complete = await apply();
  assert.match(complete, /Applying elf\/x86\/64\/ubuntu-musl/);
  assert.doesNotMatch(complete, /could not be read/);
  await writeFile(file, 'other');
  assert.match(await apply(), /ubuntu-musl\.sig could not be read: .* is damaged/);
  await rm(file);
  assert.match(await apply(), /ubuntu-musl\.sig could not be read: it is not beside the engine/);
});

test('an engine that cannot start is named, and the server goes on', { skip: !RZWEB_WASM_DIR || !sample, timeout: 60000 }, async t => {
  // a folder without a manifest is not compared with one.
  const dir = await mkdtemp(join(tmpdir(), 'rzweb-engine-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const parts = ['rizin.js', 'rizin.wasm'];
  const place = part => copyFile(join(RZWEB_WASM_DIR, part), join(dir, part));
  await Promise.all(parts.map(place));
  const { call } = await start(t, [], { RZWEB_WASM_DIR: dir, RZWEB_INVENTORY: '' });
  for (const part of parts) {
    const whole = await readFile(join(dir, part));
    await writeFile(join(dir, part), whole.subarray(0, whole.length / 2));
    for (let time = 0; time < 2; time++) {
      const { message } = await call('context_create', { path: sample }, 'no-runtime');
      assert.ok(message.includes(dir) && /does not start .*Install the engine again/.test(message), message);
    }
    await place(part);
  }
  await call('context_create', { path: sample });
});

test('the engine reaches no program, file or connection of the computer', { skip: !RZWEB_WASM_DIR, timeout: 300000 }, async () => {
  const { instantiate } = WebAssembly;
  let imports;
  WebAssembly.instantiate = (code, given) => {
    imports = given;
    return instantiate(code, given);
  };
  const engine = new WasmEngine();
  try {
    await engine.ensureModule();
  } finally {
    WebAssembly.instantiate = instantiate;
  }
  const { HEAPU8, FS } = engine.module;
  HEAPU8.set(new TextEncoder().encode('exit 7\0'), 1024);
  assert.throws(() => imports.env.system(1024), /the engine may not use child_process/);
  // its own input is empty, not the one of the server.
  assert.equal(FS.read(FS.open('/dev/stdin', 0), new Uint8Array(8), 0, 8), 0);
});

test('a plugin that a command loaded ends with its project', { skip: !RZWEB_WASM_DIR || !sample, timeout: 300000 }, async t => {
  if (!JSON.parse(await readFile(join(RZWEB_WASM_DIR, 'manifest.json'), 'utf8')).kit) return t.skip('this engine loads no plugins from files');
  const kit = await readFile(join(RZWEB_WASM_DIR, 'plugin-kit.zip'));
  const zip = openZip({ size: kit.length, read: (at, target) => target.set(kit.subarray(at, at + target.length)) });
  const hello = Buffer.concat([...zip.open([...zip.members()].find(({ name }) => name.split('/').pop() === 'hello.so')).unpack()].filter(Boolean));
  const program = new FileBytes(await readFile(sample));
  const engine = new WasmEngine();
  t.after(() => engine.close());
  await engine.openContext('one', program);
  const { module } = engine;
  await engine.openContext('two', program);
  assert.ok(engine.module === module);
  // from each folder that a command can write.
  for (const folder of ['/files', '/home/web_user', '/tmp']) {
    const { module } = engine;
    module.FS.writeFile(`${folder}/hello.so`, hello);
    module.FS.writeFile('/files/start.rz', `L ${folder}/hello.so\n`);
    engine.cmd('. /files/start.rz');
    assert.match(engine.cmd('hello you'), /^hello you, 0x/);
    await engine.openContext('next', program);
    assert.ok(engine.module !== module, folder);
    assert.equal(engine.module.linkedPlugins, undefined);
    assert.match(engine.cmd('iI'), /^arch /m);
  }
});
