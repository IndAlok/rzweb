import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rowsOf, tryRows } from '../../../scripts/command-kit.mjs';
import { stripAnsi } from '../../dist/command.js';
import { whyUnavailable } from '../../dist/unavailable.js';
import { fromKit } from '../plugin-kit.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_CONTAINERS: containers, RZWEB_WASM_DIR } = process.env;
export const skip = !RZWEB_WASM_DIR || !fixtures;
const tests = join(import.meta.dirname, '..'), own = join(tests, 'commands');
// built once, so the addresses in the rows hold everywhere.
const programs = join(tests, 'programs');
const built = skip ? '' : mkdtempSync(join(tmpdir(), 'rzweb-built-'));
if (built) {
  writeFileSync(join(built, 'hello.so'), await fromKit('hello.so'));
  process.on('exit', () => rmSync(built, { recursive: true }));
}
const table = JSON.parse(readFileSync(join(tests, 'commands.json'), 'utf8'));

export async function typeCommands(call, client, path = async file => file, part = 1, parts = 1) {
  let context_id;
  const on = async (file, depth) => {
    if (context_id) await call('context_close', { context_id });
    const from = [own, programs, fixtures, containers, tests].map(folder => join(folder, file)).find(existsSync);
    assert.ok(from, 'No file ' + file);
    ({ context_id } = await call('context_create', { path: await path(from) }));
    if (depth) await call('analysis_start', { context_id, depth });
    const missing = new Map([own, built].flatMap(folder => readdirSync(folder).filter(name => name !== file).map(name => [name, join(folder, name)])));
    return async command => {
      for (const [name, from] of missing) {
        if (!command.includes(name)) continue;
        missing.delete(name);
        await call('attach_file', { context_id, path: await path(from) });
      }
      const { content: [{ text }], isError } = await client.callTool({ name: 'command', arguments: { context_id, command } }, undefined, { timeout: 300_000 });
      const { output = '', message, log, advice, note } = JSON.parse(text);
      return { output: stripAnsi(output), error: isError ? message : undefined, log: stripAnsi(log ?? ''), advice, note };
    };
  };
  assert.deepEqual(await tryRows(rowsOf(table, part, parts, 'server'), on, whyUnavailable), []);
}

// rows differ in duration, so there are more parts than the four servers.
export const inParts = (t, run, parts = 12) => Promise.all(Array.from({ length: parts }, (_, index) => (
  t.test(`part ${index + 1} of ${parts}`, { timeout: 600_000 }, t => run(t, index + 1, parts)))));
