// ranges of a file that lie over each other, and a mapping that is used for more than one file.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { workspace } from './client.mjs';

const { RZWEB_WASM_DIR } = process.env;
const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
const target = { arch: 'x86', bits: 64, bigEndian: false, base: 0x1000, regions: [
  { offset: 0, address: 0x1000, size: 0x40 }, { offset: 0x40, address: 0x9000, size: 0x40 }, { offset: 0x80, address: 0x9000, size: 0x40, overlay: true },
] };

test('memory banks at one address are switched, saved, exported and taken back', { skip: !RZWEB_WASM_DIR, timeout: 300000 }, async t => {
  const { call, engine, root } = await workspace(t, true, true);
  const file = join(root, 'banks.bin');
  await writeFile(file, bytes);
  const on = { context_id: (await call('context_create', { path: file, target })).context_id };
  const banks = async context => (await call('list_records', { ...context, table: 'omlj' })).items.map(({ record }) => record);
  const read = async context => {
    await banks(context);
    return engine.cmd('p8 2 @ 0x9000').trim();
  };
  const [, first, second] = await banks(on);
  assert.deepEqual([first.covered, second.covered, first.delta], ['all', undefined, 0x40]);
  assert.equal(await read(on), '8081');
  const { id: revision_id } = await call('context_checkpoint', on);
  const shown = await call('edit_mapping', { ...on, change: { kind: 'show', id: first.map } });
  assert.equal(shown.map.offset, 0x40);
  assert.equal(await read(on), '4041');
  await call('context_close', on);
  assert.equal(await read(on), '4041');

  const path = join(root, 'banks.rzwebprj');
  await call('context_export_bundle', { ...on, path });
  assert.equal(await read({ context_id: (await call('context_import', { path })).context_id }), '4041');
  assert.equal((await call('context_get', on)).log.items[0].text, 'File range 0x40 to 0x80 put on top at 0x9000');
  await call('context_restore_revision', { ...on, revision_id });
  assert.equal(await read(on), '8081');

  const add = { kind: 'add', offset: 0x10, address: '0xa000', size: 0x10 };
  assert.match((await call('edit_mapping', { ...on, change: { ...add, size: 0x100 } }, true)).detail, /ends at file offset 0x110, but the file ends at 0x100/);
  await call('edit_mapping', { ...on, change: add });
  const extra = (await banks(on)).find(({ from }) => from === 0xa000);
  await call('edit_mapping', { ...on, change: { kind: 'remove', id: extra.map } });
  assert.equal((await banks(on)).length, 3);
  assert.equal((await call('edit_mapping', { ...on, change: { kind: 'show', id: 99 } }, true)).code, 'not-found');

  assert.equal((await call('attach_file', { ...on, path: file })).file.role, 'other');

  // one from the raw command stays as well. another file does not.
  await call('command', { ...on, command: 'om 3 0xb000 0x10 0x20 r-- extra' });
  assert.match((await call('command', { ...on, command: 'on malloc://64 0xc000' })).note, /does not keep the mapped range at 0xc000/);
  assert.match((await call('command', { ...on, command: 'omf rwx 1' })).note, /last for one call/);
  assert.match((await call('command', { ...on, command: 'oo' })).note, /lock lasts for one call/);
  assert.equal((await call('command', { ...on, command: 'oo; oo+' })).note, undefined);
  assert.match((await call('command', { ...on, command: 'ox 3 4' }, true)).message, /3 is the open program/);
  await call('context_close', on);
  assert.deepEqual((await banks(on)).map(({ from }) => from), [0x1000, 0x9000, 0x9000, 0xb000]);
  assert.equal(engine.cmd('p8 2 @ 0xb000').trim(), '2021');
});

test('the mapping of a project is used for another file', { skip: !RZWEB_WASM_DIR, timeout: 300000 }, async t => {
  const { call, engine, root } = await workspace(t, true);
  const [file, next, short] = ['old.bin', 'new.bin', 'short.bin'].map(name => join(root, name));
  await writeFile(file, bytes);
  await writeFile(next, Buffer.from(bytes).reverse());
  await writeFile(short, bytes.subarray(0, 0x90));
  const { context_id: target_from } = await call('context_create', { path: file, target });
  const maps = engine.cmd('omlj').replace(/"map":\d+/g, '');
  await call('context_create', { path: next, target_from });
  assert.equal(engine.cmd('omlj').replace(/"map":\d+/g, ''), maps);
  const refused = await call('context_create', { path: short, target_from }, true);
  assert.match(JSON.stringify(refused), /Region 3 ends at file offset 0xc0, but the file ends at 0x90/);
  assert.equal((await call('context_create', { path: next, target_from, target }, true)).code, 'invalid-argument');

  // a range that was added, and the other bank on top.
  const listed = async () => (await call('list_records', { context_id: target_from, table: 'omlj' })).items.map(({ record }) => record);
  await call('edit_mapping', { context_id: target_from, change: { kind: 'add', offset: 0x10, address: '0xa000', size: 0x10 } });
  await call('edit_mapping', { context_id: target_from, change: { kind: 'show', id: (await listed())[1].map } });
  await listed();
  const present = engine.cmd('omlj').replace(/"map":\d+/g, '');
  await call('context_create', { path: next, target_from });
  assert.equal(engine.cmd('omlj').replace(/"map":\d+/g, ''), present);
  assert.equal(engine.cmd('p8 2 @ 0x9000').trim(), 'bfbe');

  // a file that is mapped as a whole is, whatever its length.
  const { context_id: whole } = await call('context_create', { path: file, target: { ...target, regions: undefined } });
  await call('edit_mapping', { context_id: whole, change: { kind: 'add', offset: 0x10, address: '0xa000', size: 0x10 } });
  await call('context_create', { path: short, target_from: whole });
  assert.deepEqual(JSON.parse(engine.cmd('omlj')).map(({ from, to }) => [from, to]), [[0x1000, 0x1090], [0xa000, 0xa010]]);
  const [{ record: { map: id } }] = (await call('list_records', { context_id: whole, table: 'omlj' })).items;
  await call('edit_mapping', { context_id: whole, change: { kind: 'remove', id } });
  assert.match(JSON.stringify(await call('context_create', { path: next, target_from: whole }, true)), /no longer begins with the start of the file/);

  const plain = await call('context_create', { path: next });
  assert.equal((await call('context_create', { path: next, target_from: plain.context_id }, true)).code, 'invalid-argument');
});
