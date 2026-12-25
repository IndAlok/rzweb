// what the server writes to disk names the file, the revision and the engine that it came from.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { workspace } from './client.mjs';

const { RZWEB_TEST_ELF: sample, RZWEB_WASM_DIR } = process.env;
const skip = !RZWEB_WASM_DIR || !sample;
const sha256 = data => createHash('sha256').update(data).digest('hex');

test('a table is written with what it came from, and the same bytes every time', { skip, timeout: 300000 }, async t => {
  const { root, call } = await workspace(t);
  const { context_id } = await call('context_create', { path: sample });
  await call('analysis_start', { context_id, depth: 1 });
  const what = { table: 'iSj', query: '.te', order: 'address' };
  const write = async (name, input = what) => {
    await call('export_table', { context_id, path: join(root, name), ...input });
    return readFile(join(root, name));
  };
  const json = await write('a.json');
  const { manifest, rows } = JSON.parse(json);
  assert.deepEqual(rows, (await call('list_records', { context_id, ...what })).items.map(row => row.record));
  assert.ok(rows.length && rows.every(row => row.name.startsWith('.te')));

  const data = await readFile(sample);
  const { currentRevisionId: revision, revisions } = await call('context_get', { context_id });
  const { version } = await call('runtime_info');
  const build = revisions.find(row => row.id === revision).identity.runtimeKey;
  const facts = {
    schema: 1, project: {
      name: basename(sample), sha256: sha256(data), size: data.length, revision, depth: 1, engine: { version, build }, savedBy: build,
      target: { format: 'ELF64', arch: 'x86', bits: 64, endian: 'LE', base: '0x400000' },
    },
    table: 'Sections', command: 'iSj', origin: 'Read from the file', filter: '.te', sort: { column: 'Virtual address', descending: false }, rows: rows.length,
  };
  assert.deepEqual(manifest, facts);
  assert.ok(json.equals(await write('b.json')));

  const csv = await write('sections.csv');
  assert.equal(csv.toString().split('\r\n')[0], '"Name","Detail","Virtual address","Destination","File offset"');
  assert.deepEqual(JSON.parse(await readFile(join(root, 'sections.csv.manifest.json'), 'utf8')),
    { ...facts, files: { 'sections.csv': { sha256: sha256(csv), size: csv.length } } });
  const markdown = (await write('sections.md')).toString();
  assert.match(markdown, new RegExp('^# Sections\\n\\n- File: `' + basename(sample) + '`, [\\d,]+ bytes, SHA-256 ' + sha256(data) + '\\n'));
  assert.match(markdown, /\| `\.text` \|/);

  const before = await readdir(root);
  assert.equal((await call('export_table', { context_id, path: join(root, 'a.json'), table: 'iij' }, true)).code, 'file-exists');
  assert.equal((await call('export_table', { context_id, path: join(root, 'a.txt'), table: 'iij' }, true)).code, 'invalid-path');
  assert.deepEqual(await readdir(root), before);
  assert.ok(json.equals(await readFile(join(root, 'a.json'))));
});

test('an exported table has the headers after a change, and those from before when it is taken back', { skip, timeout: 300000 }, async t => {
  const { root, call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: sample });
  const entry = async name => {
    await call('export_table', { context_id, path: join(root, name), table: 'iej' });
    return JSON.parse(await readFile(join(root, name))).rows[0].vaddr;
  };
  const before = await entry('before.json');
  await call('command', { context_id, command: 'e io.va=false;wx 30 @ 0x18;e io.va=true' });
  assert.equal(await entry('changed.json'), before - before % 0x100 + 0x30);
  await call('command', { context_id, command: 'e io.va=false;wx ' + (before % 0x100).toString(16).padStart(2, '0') + ' @ 0x18;e io.va=true' });
  assert.equal(await entry('again.json'), before);
});

test('a project without its file opens where the file is known', { skip, timeout: 300000 }, async t => {
  const { root, call } = await workspace(t, true, true);
  const file = await readFile(sample);
  const { context_id } = await call('context_create', { path: sample });
  await call('analysis_start', { context_id, depth: 1 });
  const { address } = (await call('list_functions', { context_id, query: 'main' })).items.find(row => row.name === 'main');
  await call('rename_function', { context_id, address, name: 'start_here' });
  await call('set_comment', { context_id, address, text: 'begin \u00fcber' });
  await call('context_update', { context_id, notes: 'shared' });
  const path = join(root, 'bare.rzwebprj');
  await call('context_export_bundle', { context_id, path, format: 'without-file' });
  const code = file.subarray(0x1000, 0x1010);
  assert.ok(new Set(code).size > 4);
  assert.ok(!(await readFile(path)).includes(code), 'the package holds code');
  const rows = async (client, id) => (await client('list_functions', { context_id: id, limit: 250 })).items;
  const functions = await rows(call, context_id);
  await call('command', { context_id, command: 'wx 90 @ ' + address });
  assert.equal((await call('context_export_bundle', { context_id, path, format: 'without-file' }, true)).code, 'unsupported');
  // one engine in this process can hold one project.
  await call('context_close', { context_id });

  const other = await workspace(t);
  const refused = await other.call('context_import', { path }, true);
  assert.equal(refused.code, 'file-unavailable');
  assert.equal(refused.detail, `This project was exported without its file. Open ${basename(sample)} first and import the project again. `
    + `The file has ${file.length.toLocaleString('en-US')} bytes and the SHA-256 ${sha256(file)}.`);
  await other.call('context_create', { path: sample });
  const copy = await other.call('context_import', { path });
  assert.equal((await other.call('context_get', copy)).notes, 'shared');
  assert.deepEqual(await rows(other.call, copy.context_id), functions);
  const { rows: [first] } = await other.call('disasm', { ...copy, address, count: 1 });
  assert.deepEqual([first.address, first.comment], [address, 'begin \u00fcber']);
});
