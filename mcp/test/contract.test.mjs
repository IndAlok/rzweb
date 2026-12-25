// the records both sides exchange follow the published schema.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { workspace } from './client.mjs';

const { RZWEB_WASM_DIR, RZWEB_TEST_ELF: sample } = process.env;
const text = file => readFile(new URL(file, import.meta.url), 'utf8');

test('projects and revisions follow the schema', { skip: !RZWEB_WASM_DIR || !sample }, async t => {
  const schema = await text('../schema.json');
  assert.equal(await text('../../src/lib/context/schema.json'), schema);
  const ajv = new Ajv2020({ strict: true, allowUnionTypes: true });
  ajv.addSchema(JSON.parse(schema), 'contract');
  const check = (name, value) => {
    const valid = ajv.getSchema('contract#/properties/' + name);
    assert.ok(valid(value), JSON.stringify(valid.errors));
    // a new field needs its line in the schema.
    const { properties } = JSON.parse(schema).properties[name];
    assert.deepEqual(Object.keys(value).filter(key => !(key in properties)), []);
  };
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: sample, load_base: '0x700000' });
  await call('analysis_start', { context_id, depth: 1 });
  await call('context_update', { context_id, notes: 'kept', tags: ['kept'], pinned: true });
  const raw = await call('context_create', { path: sample, target: { arch: 'arm', bits: 16, bigEndian: false, cpu: 'cortexm', base: '0x8000' } });
  const fork = await call('context_fork', { context_id });
  for (const id of [context_id, raw.context_id, fork.id]) {
    const { revisions, log, ...context } = await call('context_get', { context_id: id });
    check('context', context);
    for (const revision of revisions) check('revision', revision);
    for (const line of log.items) check('log', line);
  }
  check('error', await call('context_get', { context_id: 'none' }, true));
});
