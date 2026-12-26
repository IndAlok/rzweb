// what a call that cannot work answers.
import assert from 'node:assert/strict';
import { chmod, mkdir, open, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { start } from './stdio.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;

test('a wrong address or name is told by its code and in plain text', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  const { call } = await start(t, ['--allow-write', '--allow-raw']);
  const { context_id } = await call('context_create', { path: sample });
  await call('command', { context_id, command: 's\0' }, 'invalid-argument');
  const on = { context_id };
  await call('disasm', { ...on, address: '0x401020' }, 'not-found');
  await call('analysis_start', { ...on, depth: 1 });
  for (const name of ['disasm', 'decompile', 'function_graph', 'function_briefing']) await call(name, { ...on, address: '0x10' }, 'not-found');
  await call('describe_location', { ...on, address: '0x10', kind: 'instruction' }, 'not-found');
  for (const name of ['function_briefing', 'function_graph', 'xrefs', 'decode_overrides']) await call(name, { ...on, address: 'ffffffffffffffff' }, 'invalid-argument');
  const { detail } = await call('rename_function', { ...on, address: '0x401020', name: 'sym._init' }, 'edit-failed');
  assert.match(detail, /^core: another function is named sym\._init$/);
  assert.equal((await call('edit_setting', { ...on, name: 'cfg.bigendian', value: 'true' }, 'invalid-argument')).detail,
    "Rizin does not take \"true\" for cfg.bigendian. core: cannot change to big endian (arch 'x86' supports only little endian)");
  await call('list_flags', { ...on, space: 'two words' }, 'invalid-name');
  assert.equal((await call('command', { ...on, command: 'e asm.syntax=zzz' }, 'command-failed')).message, 'asm.syntax takes one of these: att, intel, jz, masm, regnum.');
  assert.match((await call('command', { ...on, command: 'VV' }, 'command-failed')).message, /^Visual mode .*agf prints the graph/);
  const flag = change => call('edit_flag', { ...on, change: { name: 'mark', ...change } });
  assert.equal((await flag({ kind: 'add', address: '0x401020', size: 1 })).changed, true);
  const { currentRevisionId } = await call('context_get', on);
  assert.equal((await flag({ kind: 'change' })).changed, false);
  assert.equal((await call('context_get', on)).currentRevisionId, currentRevisionId);
  assert.equal((await flag({ kind: 'change', comment: 'x' })).changed, true);
});

test('a project whose program was closed says so, and an earlier revision brings it back', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  const { call } = await start(t, ['--allow-write', '--allow-raw']);
  const { context_id } = await call('context_create', { path: sample });
  const symbols = code => call('search_records', { context_id, domain: 'symbols', query: '_init' }, code);
  const { id: revision_id } = await call('context_checkpoint', { context_id });
  const { total } = await symbols();
  assert.ok(total > 0);
  for (const command of ['ob-*', 'r 10']) {
    await call('command', { context_id, command });
    assert.match((await symbols('unsupported')).message, /has no program loaded any more.*restore an earlier version/);
    await call('context_restore_revision', { context_id, revision_id });
    assert.equal((await symbols()).total, total);
  }
});

test('a path that cannot be used is named as the client wrote it', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  const { call, root } = await start(t, []);
  const { context_id } = await call('context_create', { path: sample });
  const nowhere = join(root, 'nowhere'), file = join(nowhere, 'a.rzwebprj');
  for (const name of ['context_create', 'context_import'])
    assert.equal((await call(name, { path: file }, 'file-unavailable')).message, `There is no file "${file}". Check the path.`);
  const save = path => call('context_export_bundle', { context_id, path }, 'file-unavailable').then(answer => answer.message);
  assert.equal(await save(file), `There is no folder "${nowhere}". Create it or choose another path.`);
  const inside = join(sample, 'a.rzwebprj');
  assert.equal(await save(inside), `There is no folder "${dirname(inside)}". Create it or choose another path.`);
  for (const name of ['context_create', 'context_import', 'list_members']) await call(name, { path: 'a\0b' }, 'invalid-path');
  await call('context_export_bundle', { context_id, path: 'a\0b.rzwebprj' }, 'invalid-path');
  // windows and root write into such a folder.
  if (process.platform === 'win32' || !process.getuid()) return;
  await mkdir(nowhere);
  await chmod(nowhere, 0o500);
  assert.match(await save(file), /a\.rzwebprj could not be written\. .* choose another path\.$/);
});

test('a text behind more bytes than rizin searches in one section is listed', { skip: !RZWEB_WASM_DIR }, async t => {
  const { call, root } = await start(t, ['--allow-write']);
  const path = join(root, 'large.bin'), at = 101 * 2 ** 20;
  await writeFile(path, '');
  await truncate(path, at + 64);
  const file = await open(path, 'r+');
  await file.write('hello strings', at);
  await file.close();
  const { context_id } = await call('context_create', { path });
  assert.deepEqual((await call('list_strings', { context_id })).items.map(row => [row.string, row.file_offset]), [['hello strings', at]]);
});

test('a file that is no project or no pack is told as that', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  const { call, root } = await start(t, ['--allow-write']);
  const { context_id } = await call('context_create', { path: sample });
  const file = async (name, data) => { await writeFile(join(root, name), data); return join(root, name); };
  const [empty, random, own] = [await file('empty.rzdb', ''), await file('random.rzdb', Buffer.alloc(300, 0x9c)), await file('own.rzdb', '/\ntype=rizin rz-db project\nversion=29\n')];
  for (const on of [{}, { context_id }]) {
    assert.match((await call('context_import', { ...on, path: empty }, 'invalid-bundle')).message, /^empty\.rzdb is empty\./);
    for (const path of [random, sample]) assert.match((await call('context_import', { ...on, path }, 'invalid-bundle')).message, /is no project\. Choose a \.rzwebprj file/);
  }
  assert.match((await call('context_import', { path: own }, 'invalid-bundle')).message, /pass the context_id/);
  const zip = Buffer.from('504b0506' + '00'.repeat(18), 'hex');
  for (const [name, data, reason] of [
    ['formats.zip', zip, /This zip file has no manifest\.json/],
    ['checked', 'pfn checked xd magic count\n', /Line 1 has no quotes\. Write pfn name "the format"\./],
    ['types', 'pfn a "x"\ntd struct a { int b; };\n', /Line 2 has no quotes\. Write td "the C type"\./],
    ['script', 'pfn a "x"\n!ls\n', /Line 2 is no definition/],
  ]) assert.match((await call('attach_file', { context_id, path: await file(name, data), role: 'data' }, 'invalid-pack')).message, reason);
});
