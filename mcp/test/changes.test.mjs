// the bytes that differ between two projects or revisions.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { workspace } from './client.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_WASM_DIR } = process.env;
const skip = !RZWEB_WASM_DIR || !fixtures;

test('two files are compared byte by byte', { skip }, async t => {
  const { root, call } = await workspace(t);
  const path = join(fixtures, 'tiny');
  const before = await readFile(path);
  const after = Buffer.concat([before, Buffer.from('tail')]);
  after.writeUInt16LE(0x9090, 0x1120);
  // the symbol table is never loaded into memory.
  for (let at = 0x3040; at < 0x3040 + 300; at++) after[at] ^= 0xff;
  const edited = join(root, 'edited');
  await writeFile(edited, after);
  const { context_id: baseline_id } = await call('context_create', { path });
  const { context_id } = await call('context_create', { path: edited });
  const compare = async more => call('compare_contexts', { context_id, baseline_id, bytes: true, ...more });
  const all = await compare();
  assert.deepEqual([all.total, all.changed, all.baseline_size, all.size], [3, 306, before.length, after.length]);
  const [code, symbols, tail] = all.items;
  assert.deepEqual(code, { offset: 0x1120, length: 2, addresses: ['0x401120'], before: before.toString('hex', 0x1120, 0x1122), after: '9090' });
  assert.deepEqual([symbols.offset, symbols.length, symbols.addresses], [0x3040, 300, []]);
  assert.equal(symbols.after, after.toString('hex', 0x3040, 0x3040 + 256));
  assert.deepEqual(tail, { offset: before.length, length: 4, addresses: [], before: '', after: Buffer.from('tail').toString('hex') });
  const page = await compare({ offset: 1, limit: 1 });
  assert.deepEqual([page.items, page.total, page.offset, page.limit], [[symbols], 3, 1, 1]);
  assert.equal((await compare({ context_id: baseline_id })).total, 0);
  assert.equal((await call('compare_contexts', { context_id, baseline_id, bytes: true, current_address: '0x401115', baseline_address: '0x401115' }, true)).code,
    'invalid-comparison');
});
