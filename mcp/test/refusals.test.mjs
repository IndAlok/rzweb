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
  const flag = change => call('edit_flag', { ...on, change: { name: 'mark', ...change } });
  assert.equal((await flag({ kind: 'add', address: '0x401020', size: 1 })).changed, true);
  const { currentRevisionId } = await call('context_get', on);
  assert.equal((await flag({ kind: 'change' })).changed, false);
  assert.equal((await call('context_get', on)).currentRevisionId, currentRevisionId);
  assert.equal((await flag({ kind: 'change', comment: 'x' })).changed, true);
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

test('a file with more bytes than rizin searches for strings names the setting that allows it', { skip: !RZWEB_WASM_DIR }, async t => {
  const { call, root } = await start(t, ['--allow-write']);
  const path = join(root, 'large.bin'), at = 101 * 2 ** 20;
  await writeFile(path, '');
  await truncate(path, at + 64);
  const file = await open(path, 'r+');
  await file.write('hello strings', at);
  await file.close();
  const { context_id } = await call('context_create', { path });
  const { message } = await call('list_strings', { context_id }, 'unavailable');
  const [name] = /search\.str\.\w+/.exec(message);
  await call('edit_setting', { context_id, name, value: '0x8000000' });
  assert.deepEqual((await call('list_strings', { context_id })).items.map(row => [row.string, row.file_offset]), [['hello strings', at]]);
});
