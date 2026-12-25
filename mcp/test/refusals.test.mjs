// what a call that cannot work answers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { start } from './stdio.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;

test('a wrong address or name is told by its code and in plain text', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  const { call } = await start(t, ['--allow-write']);
  const { context_id } = await call('context_create', { path: sample });
  const on = { context_id };
  await call('disasm', { ...on, address: '0x401020' }, 'not-found');
  await call('analysis_start', { ...on, depth: 1 });
  for (const name of ['disasm', 'decompile', 'function_graph', 'function_briefing']) await call(name, { ...on, address: '0x10' }, 'not-found');
  await call('describe_location', { ...on, address: '0x10', kind: 'instruction' }, 'not-found');
  for (const name of ['function_briefing', 'function_graph', 'xrefs', 'decode_overrides']) await call(name, { ...on, address: 'ffffffffffffffff' }, 'invalid-argument');
  const { detail } = await call('rename_function', { ...on, address: '0x401020', name: 'sym._init' }, 'edit-failed');
  assert.match(detail, /^core: another function is named sym\._init$/);
  const flag = change => call('edit_flag', { ...on, change: { name: 'mark', ...change } });
  assert.equal((await flag({ kind: 'add', address: '0x401020', size: 1 })).changed, true);
  const { currentRevisionId } = await call('context_get', on);
  assert.equal((await flag({ kind: 'change' })).changed, false);
  assert.equal((await call('context_get', on)).currentRevisionId, currentRevisionId);
  assert.equal((await flag({ kind: 'change', comment: 'x' })).changed, true);
});
