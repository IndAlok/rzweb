import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { start } from './stdio.mjs';
import { outsideFetch } from '../dist/outsideFetch.js';
import { needs } from './needs.mjs';
import { startSymbolServer } from './symbol-server.mjs';

const { RZWEB_CONTAINERS: folder } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_CONTAINERS');

async function open(t, how, file, flags = ['--allow-write']) {
  const server = await startSymbolServer(folder);
  t.after(server.close);
  const side = await start(t, ['--allow-network', '--debuginfod', `${server.url}/${how}`, '--pdb-server', `${server.url}/${how}/`, ...flags]);
  const { context_id } = await side.call('context_create', { path: join(folder, file) });
  return { ...side, ...server, on: { context_id } };
}

test('without the switch no server is asked', { skip }, async t => {
  const { client, call } = await start(t, ['--allow-write']);
  const { context_id } = await call('context_create', { path: join(folder, 'shapes-stripped') });
  assert.match((await call('find_debug_file', { context_id }, 'not-permitted')).message, /--allow-network/);
  assert.match(client.getInstructions(), /opens no connection\./);
  assert.equal((await call('runtime_info')).permissions.symbolServers, undefined);
});

test('a wrong address or a missing switch ends the start', () => {
  const entry = fileURLToPath(new URL('../dist/index.js', import.meta.url));
  const said = (...flags) => spawnSync(process.execPath, [entry, ...flags], { input: '', encoding: 'utf8' });
  for (const [flags, words] of [[['--debuginfod', 'https://localhost'], /--debuginfod needs --allow-network/],
    [['--allow-network', '--pdb-server', 'ftp://localhost'], /--pdb-server: Enter the address/], [['--allow-network', '--pdb-server'], /--pdb-server: Enter the address/]]) {
    const { status, stderr } = said(...flags);
    assert.equal(status, 1);
    assert.match(stderr, words);
  }
});

test('a debug file is found by the build id, shown with its size and attached on request', { skip }, async t => {
  const { client, call, on, url, asked } = await open(t, 'found', 'shapes-stripped');
  const tool = (await client.listTools()).tools.find(({ name }) => name === 'find_debug_file');
  assert.equal(tool.annotations.openWorldHint, true);
  assert.ok(client.getInstructions().includes(url));
  assert.deepEqual(asked, [], 'asked by itself');
  const size = (await readFile(join(folder, 'shapes.debug'))).length;
  const found = await call('find_debug_file', on);
  assert.deepEqual([found.server, found.size, found.address], [url + '/found', size, `${url}/found/buildid/${found.sent.build_id}/debuginfo`]);
  assert.equal((await call('project_files', on)).total, 0);
  const { file } = await call('find_debug_file', { ...on, download: true });
  assert.deepEqual([file.role, file.size], ['debug', size]);
  assert.ok((await call('debug_companion_records', on)).total > 0);
  assert.ok(asked.every(({ method, address, referer, cookie }) => method === 'GET' && found.address.endsWith(address) && !referer && !cookie));
  await call('analysis_start', { ...on, depth: 2 });
  assert.ok((await call('list_functions', { ...on, query: 'area' })).total > 0);
});

test('a pdb is found by its name, guid and age, also in a cabinet', { skip }, async t => {
  for (const [how, name] of [['found', 'point.pdb'], ['packed', 'point.pd_']]) {
    const { call, on, url } = await open(t, how, 'point.exe');
    const { sent, address } = await call('find_debug_file', on);
    assert.equal(sent.pdb_name, 'point.pdb');
    assert.equal(address, `${url}/${how}/point.pdb/${sent.guid_and_age}/${name}`);
    assert.equal((await call('find_debug_file', { ...on, download: true })).file.path, name);
    assert.ok((await call('debug_companion_records', { ...on, table: 'isj' })).items.length);
  }
});

test('a server that sends on is followed, but not in circles', { skip }, async t => {
  const { call, on } = await open(t, 'moved', 'shapes-stripped');
  const { file } = await call('find_debug_file', { ...on, download: true });
  assert.equal(file.role, 'debug');
  const circle = await open(t, 'circle', 'shapes-stripped');
  assert.match((await circle.call('find_debug_file', circle.on, 'unavailable')).message, /sends on again and again/);
  assert.equal(circle.asked.length, 5);
});

test('a server elsewhere leads neither into the own network nor out of the encryption', async t => {
  let to = '';
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (address, { redirect }) => {
    assert.equal(redirect, 'manual');
    asked.push(String(address));
    return asked.length > 1 ? new Response('here') : new Response(null, { status: 302, headers: { location: to } });
  });
  const ask = (from, target) => { to = target; asked.length = 0; return outsideFetch(from, {}); };
  for (const target of ['https://127.0.0.1/', 'https://localhost/', 'https://10.1.2.3/', 'https://169.254.169.254/latest', 'https://192.168.1.1/', 'https://0x7f.1/', 'https://[::1]/', 'https://[::ffff:10.0.0.1]/', 'https://[fd00::1]/', 'https://[fe80::1]/',
    'https://[64:ff9b::7f00:1]/', 'https://[64:ff9b::10.0.0.1]/', 'https://[64:ff9b:1::c0a8:101]/', 'https://[64:ff9b:1:7f00:0:100::]/', 'https://[2002:7f00:1::]/', 'https://[2002:a01:203::1]/', 'https://[2001:0:1::1]/']) {
    await assert.rejects(ask('https://192.0.2.1/file', target), /lies in your own network/, target);
    assert.equal(asked.length, 1);
  }
  await assert.rejects(ask('https://192.0.2.1/file', 'http://192.0.2.2/'), /not encrypted/);
  await assert.rejects(ask('https://192.0.2.1/file', 'file:///etc/passwd'), /no address of a web server/);
  assert.equal(await (await ask('https://192.0.2.1/file', '/other')).text(), 'here');
  assert.deepEqual(asked, ['https://192.0.2.1/file', 'https://192.0.2.1/other']);
  assert.equal((await ask('https://192.0.2.1/file', 'https://192.0.2.2/x')).status, 200);
  for (const target of ['https://[64:ff9b::c000:202]/', 'https://[64:ff9b:1::c000:202]/', 'https://[2002:c000:202::1]/', 'https://[2001:db8::1]/']) assert.equal((await ask('https://192.0.2.1/file', target)).status, 200, target);
  assert.equal((await ask('http://10.0.0.1/file', 'http://10.0.0.2/x')).status, 200);
});

test('a pdb name that would leave the folder of the server asks nobody', { skip }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'rzweb-pdb-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const program = await readFile(join(folder, 'point.exe'));
  const at = program.indexOf('RSDS') + 24;
  program.fill(0, at, program.indexOf(0, at)).write('..', at);
  await writeFile(join(dir, 'dots.exe'), program);
  const { call, asked } = await open(t, 'found', 'point.exe');
  const { context_id } = await call('context_create', { path: join(dir, 'dots.exe') });
  assert.match((await call('find_debug_file', { context_id }, 'not-found')).message, /names no PDB file/);
  assert.deepEqual(asked, []);
});

test('what a server does wrong is named and adds nothing', { skip }, async t => {
  for (const [how, code, words] of [['missing', 'not-found', /has no debug file of this build/], ['wrong', 'invalid-debug-file', /./],
    ['cut', 'failed', /cut off after .* of /], ['broken', 'unavailable', /status 503/]]) {
    const { call, on } = await open(t, how, 'shapes-stripped');
    assert.match((await call('find_debug_file', { ...on, download: true }, code)).message, words);
    assert.equal((await call('project_files', on)).total, 0);
  }
  const large = await open(t, 'large', 'shapes-stripped');
  assert.equal((await large.call('find_debug_file', large.on)).size, 2 ** 28);
  const unsized = await open(t, 'unsized', 'shapes-stripped');
  const { size } = await unsized.call('find_debug_file', unsized.on);
  assert.equal(size, null);
  assert.equal((await unsized.call('find_debug_file', { ...unsized.on, download: true })).file.role, 'debug');
  const gone = await open(t, 'found', 'shapes-stripped', []);
  await gone.call('find_debug_file', { ...gone.on, download: true }, 'not-permitted');
  await gone.close();
  assert.match((await gone.call('find_debug_file', gone.on, 'unavailable')).message, /could not be reached/);
});

test('a download shows how far it is and can be stopped while other tools answer', { skip }, async t => {
  const { client, call, on } = await open(t, 'slow', 'shapes-stripped');
  const stop = new AbortController();
  const steps = [];
  const download = client.callTool({ name: 'find_debug_file', arguments: { ...on, download: true } }, undefined,
    { signal: stop.signal, onprogress: step => { steps.push(step); if (steps.length === 2) stop.abort(); } });
  await call('binary_info', on);
  await assert.rejects(download);
  assert.ok(steps[0].progress < steps[1].progress && steps[1].progress < steps[1].total, JSON.stringify(steps));
  assert.equal((await call('project_files', on)).total, 0);
});
