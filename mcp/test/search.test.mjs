// searches over records, the bytes of the file and mapped memory.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { workspace } from './client.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_WASM_DIR } = process.env;
const skip = !RZWEB_WASM_DIR || !fixtures;
const at = name => join(fixtures, name);

test('a search says whether everything was searched', { skip }, async t => {
  const { root, call } = await workspace(t);
  const { context_id } = await call('context_create', { path: at('tiny') });
  const search = async (query, more) => {
    const { total, state, message } = await call('search_records', { context_id, domain: 'functions', query, ...more });
    return { total, state, message };
  };
  for (const domain of ['functions', 'references', 'instructions']) {
    const early = await search('main', { domain });
    assert.deepEqual([early.total, early.state], [0, 'not-analyzed']);
    assert.match(early.message, /Analyze it first/);
  }
  await call('analysis_start', { context_id, depth: 1 });
  assert.deepEqual(await search('main'), { total: 1, state: 'complete', message: undefined });
  assert.deepEqual(await search('no such name'), { total: 0, state: 'complete', message: undefined });
  assert.equal((await call('search_file', { context_id, kind: 'hex', query: 'c3' })).state, 'complete');

  const large = new Uint8Array(10 * 1024 * 1024 + 256);
  large.set(await readFile(at('tiny')));
  large.set(new TextEncoder().encode('only at the end'), large.length - 200);
  const path = join(root, 'large');
  await writeFile(path, large);
  const tail = { ...await call('context_create', { path }), domain: 'strings', query: 'only at the end' };
  const strings = async more => {
    const { total, state, message } = await call('search_records', { context_id: tail.context_id, domain: tail.domain, query: tail.query, ...more });
    return { total, state, message };
  };
  assert.deepEqual(await strings(), { total: 0, state: 'partial', message: 'Only strings in data sections were searched.' });
  assert.deepEqual(await strings({ whole_file: true }), { total: 1, state: 'complete', message: undefined });
});

test('an empty list of a file that was never analyzed says so', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: at('tiny') });
  const main = (await call('list_flags', { context_id, query: 'main' })).items.find(({ name }) => name === 'main').address;
  const read = () => Promise.all([
    call('list_functions', { context_id }), call('call_graph', { context_id }), call('xrefs', { context_id, address: main }),
  ]);
  for (const { state, message } of await read()) {
    assert.equal(state, 'not-analyzed');
    assert.match(message, /Analyze it first/);
  }
  await call('analysis_start', { context_id, depth: 1 });
  assert.deepEqual((await read()).map(({ state }) => state), [undefined, undefined, undefined]);
  assert.equal((await call('list_functions', { context_id, query: 'no such name' })).state, undefined);
});

test('instructions are searched in every function, and a partial answer can be continued', { skip }, async t => {
  const { call, client } = await workspace(t);
  const { context_id } = await call('context_create', { path: at('debug-pie') });
  await call('analysis_start', { context_id, depth: 1 });
  const search = { context_id, domain: 'instructions', query: 'lea' };
  const { items } = await call('list_functions', { context_id, limit: 100 });
  const expected = [];
  for (const { address, name } of items) {
    const { hits } = await call('search_records', { ...search, function_address: address });
    expected.push(...hits.map(hit => [hit.address, name]));
  }
  expected.sort(([a], [b]) => Number(BigInt(a) - BigInt(b)));
  const listed = hits => hits.map(hit => [hit.address, hit.function]);
  const all = await call('search_records', search);
  assert.deepEqual(listed(all.hits), expected);
  assert.deepEqual([all.state, all.functions], ['complete', { searched: items.length, total: items.length }]);

  const parts = [];
  let next;
  do {
    const part = await call('search_records', { ...search, limit: 2, continue_from: next });
    parts.push(...part.hits);
    assert.equal(part.state, part.next ? 'partial' : 'complete');
    next = part.next;
  } while (next);
  assert.deepEqual(listed(parts), expected);
  assert.match((await call('search_records', { ...search, page: 1 }, true)).message, /no pages.*continue_from/);
  const expression = { context_id, query: 'a+', kind: 'regex', space: 'mapped' };
  assert.match((await call('search_file', { ...expression, page: 1 }, true)).message, /no pages.*next/);
  assert.equal((await call('search_records', { ...search, continue_from: '0x1' }, true)).code, 'invalid-argument');
  const abort = new AbortController();
  const given = client.callTool({ name: 'search_records', arguments: search }, undefined, { signal: abort.signal });
  abort.abort();
  await assert.rejects(given);
  assert.equal((await call('search_records', { ...search, limit: 1 })).total, 1);
});

test('memory is searched by address, and text by an expression', { skip }, async t => {
  const { root, call } = await workspace(t);
  const path = join(root, 'rom.bin');
  const data = new Uint8Array(0x100);
  data.set(new TextEncoder().encode('key = "42"; ' + 'a'.repeat(60)), 0x10);
  data.set(Buffer.from('key', 'utf16le'), 0x81);
  await writeFile(path, data);
  const { context_id } = await call('context_create', { path, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0xffff800000001000' } });
  const search = async args => call('search_file', { context_id, space: 'mapped', ...args });
  const found = await search({ kind: 'string', query: 'KEY', fold_ascii: true });
  assert.deepEqual([found.space, found.state, found.count, found.matches], ['mapped', 'complete', 1, [{ address: '0xffff800000001010', file_offset: 16 }]]);
  assert.deepEqual((await search({ kind: 'string', encoding: 'utf16le', query: 'key' })).matches, [{ address: '0xffff800000001081', file_offset: 0x81 }]);
  assert.equal((await search({ kind: 'string', query: 'key', start: '0xffff800000001011' })).count, 0);
  assert.deepEqual((await search({ kind: 'regex', query: '\\w+ = "\\d+"' })).matches,
    [{ address: '0xffff800000001010', file_offset: 16, text: 'key = "42"' }]);

  const steps = await search({ kind: 'regex', query: '(a+)+[bc]' });
  assert.deepEqual([steps.state, steps.count], ['partial', 0]);
  assert.match(steps.message, /too many steps/);
  const failed = async (args, code) => assert.equal((await call('search_file', { context_id, ...args }, true)).code, code);
  await failed({ space: 'mapped', kind: 'regex', query: '[a-z' }, 'invalid-pattern');
  await failed({ kind: 'regex', query: 'key' }, 'invalid-argument');
  await failed({ space: 'mapped', kind: 'hex', query: '00', end: '0x1000' }, 'invalid-argument');
});
