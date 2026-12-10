import assert from 'node:assert/strict';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { join, sep } from 'node:path';
import test from 'node:test';
import { elf } from '../../scripts/known-builds.mjs';
import { readRecord } from '../dist/analysisRecord.js';
import { startHost } from './host.mjs';
import { needs } from './needs.mjs';
import { program } from './program.mjs';
import { start } from './stdio.mjs';

const { RZWEB_TEST_ELF: sample, RZWEB_FIXTURES } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_TEST_ELF', 'RZWEB_FIXTURES');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function projectOf(t, file, prepare = async () => {}) {
  const local = await start(t, ['--allow-write']);
  const sent = typeof file === 'string' ? file : join(local.root, 'program');
  if (sent !== file) await writeFile(sent, file);
  const { context_id } = await local.call('context_create', { path: sent });
  await prepare(local, context_id);
  const path = join(local.root, 'sent.rzwebprj');
  await local.call('context_export_bundle', { context_id, path });
  return { local, context_id, data: await readFile(path) };
}

function visitor(host, from = '192.0.2.1') {
  const ask = async (path, options = {}) => {
    const response = await fetch(host.url + path, { ...options, headers: { 'x-real-ip': from, ...options.headers } });
    const body = new Uint8Array(await response.arrayBuffer());
    const type = response.headers.get('content-type') ?? '';
    return { status: response.status, headers: response.headers, body, ...type.startsWith('application/json') && JSON.parse(new TextDecoder().decode(body)) };
  };
  const send = (data, plan = { depth: 2 }) => ask('/jobs?plan=' + encodeURIComponent(JSON.stringify(plan)), { method: 'POST', body: data });
  const end = async id => {
    for (;; await pause(100)) {
      const now = await ask('/jobs/' + id);
      if (!['waiting', 'running'].includes(now.state)) return now;
    }
  };
  return { ask, send, end, stop: id => ask('/jobs/' + id, { method: 'DELETE' }) };
}

const limits = more => ({ visitor_header: 'x-real-ip', limits: more });
const stored = async host => (await readdir(join(host.store, 'jobs'), { recursive: true }));

test('a program comes back analyzed as it is analyzed here, and nothing of it stays', { skip }, async t => {
  const { local, context_id, data } = await projectOf(t, sample);
  const host = await startHost(t, limits());
  const page = visitor(host);
  const { status, id } = await page.send(data);
  assert.equal(status, 201);
  const done = await page.end(id);
  const here = await local.call('analysis_start', { context_id, depth: 2 });
  assert.equal(done.state, 'done');
  assert.deepEqual([done.complete, done.depth, done.functions, done.references, done.coverage], [true, 2, here.functions, here.references, here.coverage]);
  assert.deepEqual((await stored(host)).map(name => name.split(sep).length).sort(), [1, 2, 3]);
  const { body } = await page.ask(`/jobs/${id}/result`);
  const path = join(local.root, 'here.rzdb');
  await local.call('context_export_bundle', { context_id, path, format: 'raw' });
  const own = await readFile(path);
  const text = bytes => new TextDecoder().decode(bytes).replaceAll(/[0-9a-f-]{36}(?=\.(?:bin|rzdb))/g, 'id').replace(/\n\/rzweb\n[^]*$/, '');
  assert.equal(text(body), text(own));
  assert.deepEqual(Object.keys(readRecord(body).runs), Object.keys(readRecord(own).runs));
  assert.equal((await page.stop(id)).status, 200);
  assert.deepEqual(await stored(host), []);
  assert.equal((await page.ask('/jobs/' + id)).status, 404);
});

test('a program that was not taken does not count for the day', { skip }, async t => {
  const host = await startHost(t, limits({ jobs_per_day: 1, file_mb: 1 }));
  const page = visitor(host);
  const data = new Uint8Array(1000);
  assert.equal((await page.send(new Uint8Array(6 * 2 ** 20))).status, 413);
  const { status, id } = await page.send(data);
  assert.equal(status, 201);
  await page.stop(id);
  const { status: last, message } = await page.send(data);
  assert.equal(last, 429);
  assert.match(message, /as many programs as the server takes in a day/);
});

test('a program that is still on its way is work for the machine itself, not for a visitor', { skip }, async t => {
  const host = await startHost(t, limits());
  const busy = async () => (await (await fetch(host.url + '/health')).json()).busy;
  assert.equal(await busy(), false);
  const sent = request(host.url + '/jobs?plan=' + encodeURIComponent('{"depth":1}'), { method: 'POST', headers: { 'content-length': 1000 } });
  sent.on('error', () => {});
  sent.write('x');
  for (let tries = 0; !await busy(); tries++) {
    assert.ok(tries < 50, 'the server never says that it is busy');
    await pause(100);
  }
  assert.ok(!('busy' in await visitor(host).ask('/health')));
  sent.destroy();
  for (let tries = 0; await busy(); tries++) {
    assert.ok(tries < 50, 'the server stays busy');
    await pause(100);
  }
});

test('names, comments and removed functions of the project go along', { skip }, async t => {
  const { data } = await projectOf(t, sample, async ({ call }, context_id) => {
    await call('analysis_start', { context_id, depth: 1 });
    await call('rename_function', { context_id, address: '0x401106', name: 'start_here' });
    await call('set_comment', { context_id, address: '0x401106', text: 'mine' });
  });
  const page = visitor(await startHost(t, limits()));
  const { id } = await page.send(data);
  assert.equal((await page.end(id)).depth, 2);
  const text = new TextDecoder().decode((await page.ask(`/jobs/${id}/result`)).body);
  assert.match(text, /start_here/);
  assert.match(text, /mine/);
});

test('library functions get their names from the signatures of the engine', { skip }, async t => {
  // zi_read32 and labs as musl has them.
  const { data } = await projectOf(t, elf([['first', '0fb6070fb65703c1e01809d00fb65701c1e21009d00fb65702c1e20809d0c3'], ['second', '4889fa4889f848c1fa3f4831d04829d0c3']]));
  const page = visitor(await startHost(t, limits()));
  const { id } = await page.send(data, { depth: 3 });
  assert.equal((await page.end(id)).depth, 3);
  const text = new TextDecoder().decode((await page.ask(`/jobs/${id}/result`)).body);
  assert.match(text, /flirt\.zi_read32/);
  assert.match(text, /flirt\.labs/);
});

test('the line shows a place, a stop frees it, and one network has a limit', { skip }, async t => {
  const { data } = await projectOf(t, join(RZWEB_FIXTURES, 'tiny'));
  const host = await startHost(t, limits({ jobs: 1, jobs_waiting: 2 }));
  const pages = ['192.0.2.1', '192.0.2.2', '192.0.2.3'].map(from => visitor(host, from));
  const again = { depth: 3, again: true };
  const first = await pages[0].send(data, again);
  const second = await pages[0].send(data, again);
  assert.deepEqual([second.state, second.place], ['waiting', 1]);
  const refused = await pages[0].send(data, again);
  assert.deepEqual([refused.status, refused.code], [429, 'busy']);
  const third = await pages[1].send(data, again);
  assert.equal(third.place, 2);
  assert.equal((await visitor(host).ask('/health')).jobs_waiting, 2);
  const full = await pages[2].send(data, again);
  assert.match(full.message, /wait for the server already/);
  await pages[0].stop(second.id);
  assert.notEqual((await pages[1].ask('/jobs/' + third.id)).place, 2);
  await pages[0].stop(first.id);
  assert.equal((await pages[1].end(third.id)).state, 'done');
  await pages[1].stop(third.id);
  assert.deepEqual(await stored(host), []);
});

test('all networks of one customer have four times the places of one', { skip }, async t => {
  const { data } = await projectOf(t, join(RZWEB_FIXTURES, 'tiny'));
  const host = await startHost(t, limits({ jobs: 1, jobs_waiting: 20, jobs_per_visitor: 1 }));
  const send = from => visitor(host, from).send(data);
  for (let net = 1; net <= 4; net++) assert.equal((await send(`2001:db8:1:${net}::1`)).status, 201);
  assert.equal((await send('2001:db8:1:5::1')).status, 429);
  assert.equal((await send('2001:db8:2:1::1')).status, 201);
  assert.equal((await send('192.0.2.1')).status, 201);
});

test('time and memory have a limit that is told, and a page that is gone leaves nothing', { skip }, async t => {
  const { data } = await projectOf(t, sample);
  const { data: large } = await projectOf(t, program(20000));
  const slow = visitor(await startHost(t, limits({ call_cpu_s: 1 })));
  const { id } = await slow.send(large, { depth: 3 });
  const ended = await slow.end(id);
  if (ended.state === 'done') assert.ok(!ended.complete && ended.depth < 3);
  else assert.match(ended.message, /more time than this server gives/);
  // either the process passes its limit first, or the engine is refused more.
  for (const engine_mb of [8, 70]) {
    const small = visitor(await startHost(t, limits({ engine_mb })));
    const poor = await small.send(large);
    assert.match((await small.end(poor.id)).message, /more memory than this server gives/);
  }
  const host = await startHost(t, limits({ job_kept_s: 1 }));
  assert.equal((await visitor(host).send(data)).status, 201);
  // a folder being removed cannot be read.
  for (const end = Date.now() + 60_000; (await readdir(join(host.store, 'jobs'))).length; await pause(200)) assert.ok(Date.now() < end, 'still stored');
});

test('what is no program of a page is refused', { skip }, async t => {
  const host = await startHost(t, limits({ file_mb: 1 }));
  const page = visitor(host);
  for (const plan of [{}, { depth: 4 }, { depth: 1, passes: ['aac'] }, { passes: ['!id'] }, { depth: 1, context_id: 'x' }, { passes: ['aac'], range: { from: '0;x', to: '1' } }]) {
    assert.equal((await page.send(new Uint8Array(9), plan)).code, 'invalid-argument', JSON.stringify(plan));
  }
  assert.equal((await page.send(new Uint8Array(2 ** 20 + 1))).status, 413);
  const { id } = await page.send(new Uint8Array(100));
  const failed = await page.end(id);
  assert.deepEqual([failed.state, failed.code], ['failed', 'invalid-bundle']);
  assert.equal((await page.ask(`/jobs/${id}/result`)).status, 404);
  assert.equal((await page.ask('/jobs/..%2f..%2fsecret')).status, 404);
  assert.equal((await page.ask('/jobs', { method: 'POST', headers: { origin: 'https://other.test' } })).status, 403);
  await page.stop(id);
  assert.deepEqual(await stored(host), []);
});
