import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { missing, needs } from './needs.mjs';

test('a test that is left out names the variable or file it needs', () => {
  assert.equal(needs('PATH'), false);
  assert.equal(needs('PATH', 'RZWEB_NEVER_SET'), 'RZWEB_NEVER_SET is not set');
  assert.equal(missing(process.execPath), false);
  assert.equal(missing(process.execPath, '/no/such'), '/no/such is not there');
});

test('no test is left out by a condition alone', () => {
  const folder = new URL('./', import.meta.url);
  const silent = readdirSync(folder).filter(name => name.endsWith('.test.mjs'))
    .flatMap(name => readFileSync(new URL(name, folder), 'utf8').split('\n').filter(line => /^\s*(test\(.*|)\{ skip: ([^,}]*\|\| )?(![\w.]+|[\w.]+ [!=]== \S+?)( \|\||,| \})/.test(line)).map(line => `${name}: ${line}`));
  assert.deepEqual(silent, []);
});

test('the pages of the server say why they were not opened', () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(RZWEB_|NODE_TEST_CONTEXT|NODE_OPTIONS)/.test(name)));
  const { stdout } = spawnSync(process.execPath, ['--test', '--test-reporter=tap', fileURLToPath(new URL('./host-pages.test.mjs', import.meta.url))], { env, encoding: 'utf8' });
  const lines = stdout.split('\n').filter(line => line.includes('# SKIP'));
  assert.ok(lines.length > 1, stdout);
  for (const line of lines) assert.match(line, /# SKIP RZWEB_WASM_DIR is not set$/);
});
