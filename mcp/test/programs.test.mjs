import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { goProgram } from '../../scripts/go-program.mjs';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const { RZWEB_WASM_DIR: engine, RZWEB_FIXTURES: fixtures } = process.env;
const plugins = engine ? JSON.parse(readFileSync(join(engine, 'manifest.json'), 'utf8')).plugins?.map(plugin => plugin.name) ?? [] : [];
const skip = name => needs('RZWEB_FIXTURES') || !plugins.includes(name) && `this engine has no ${name}`;

test('a pass names the functions and types of a go program, and refuses another one', { skip: skip('goresym') }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'rzweb-go-'));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5 }));
  await writeFile(join(root, 'go'), goProgram(['main.main', 'main.(*point).area'], [['point', 8, [['x', 'int32', 0], ['y', 'int32', 4]]]]));
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(root, 'go') });
  const { phases, functions } = await call('analysis_start', { context_id, passes: ['goresym'] });
  assert.deepEqual([phases, functions], [['aa', 'goresym'], 2]);
  const { items } = await call('list_functions', { context_id });
  assert.deepEqual(items.map(item => item.name).sort(), ['sym.go.main.__point_.area', 'sym.go.main.main']);
  assert.match((await call('command', { context_id, command: 'tsc main_point' })).output, /int32_t y;/);

  const other = await call('context_create', { path: join(fixtures, 'stripped') });
  assert.deepEqual(await call('analysis_start', { context_id: other.context_id, passes: ['goresym'] }, true), {
    code: 'unsupported', message: 'goresym failed: This file has no function table of Go. The pass works only on programs written in Go. The results of aa were saved.',
  });
  await writeFile(join(root, 'bytes'), Buffer.alloc(64, 0x90));
  for (const [path, options, reason] of [['bytes', undefined, /^goresym failed: This file has no function table of Go\./], ['go', '-n', /^goresym failed: The file is open without a format, .* without -n/]]) {
    const { context_id } = await call('context_create', { path: join(root, path), options });
    const { code, message } = await call('analysis_start', { context_id, passes: ['goresym'] }, true);
    assert.deepEqual([code, reason.test(message)], ['unsupported', true], message);
  }
});

test('retdec writes a function, with the addresses of its lines', { skip: skip('retdec') }, async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny') });
  await call('analysis_start', { context_id, depth: 1 });
  const main = (await call('list_functions', { context_id })).items.find(item => item.name === 'main').address;
  const { engine: by, code, addresses } = await call('decompile', { context_id, address: main, selected: 'pdz' });
  assert.equal(by, 'pdz');
  assert.match(code, /\bmain\(/);
  assert.equal(addresses.length, code.split('\n').length);
  assert.ok(addresses.includes(main));
});

test('keystone assembles for a processor that rizin itself only reads', { skip: skip('keystone') }, async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'ppc.o') });
  assert.match((await call('command', { context_id, command: 'pa addi r3, r3, 1' })).output, /^38630001\n$/);
});
