// types the rows of commands.json through the command tool of a server.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { rowsOf, tryRows } from '../../scripts/command-kit.mjs';
import { stripAnsi } from '../dist/command.js';
import { whyUnavailable } from '../dist/unavailable.js';

const { RZWEB_FIXTURES: fixtures, RZWEB_CONTAINERS: containers, RZWEB_WASM_DIR } = process.env;
export const skip = !RZWEB_WASM_DIR || !fixtures;
const own = join(import.meta.dirname, 'commands');
// built once, so that the addresses in the rows hold everywhere.
const programs = join(import.meta.dirname, 'programs');
const table = JSON.parse(readFileSync(join(import.meta.dirname, 'commands.json'), 'utf8'));

// `path` gives the server's name of a file of this computer.
export async function typeCommands(call, client, path = async file => file, part = 1, parts = 1) {
  let context_id;
  const on = async (file, depth) => {
    if (context_id) await call('context_close', { context_id });
    const from = [own, programs, fixtures, containers, import.meta.dirname].map(folder => join(folder, file)).find(existsSync);
    assert.ok(from, 'No file ' + file);
    ({ context_id } = await call('context_create', { path: await path(from) }));
    if (depth) await call('analysis_start', { context_id, depth });
    // an attached file costs a tenth of a second here, so only those that the rows of this file name.
    const lines = JSON.stringify(table.filter(row => row.file === file));
    for (const name of readdirSync(own)) if (name !== file && lines.includes(name)) await call('attach_file', { context_id, path: await path(join(own, name)) });
    return async command => {
      const { content: [{ text }], isError } = await client.callTool({ name: 'command', arguments: { context_id, command } }, undefined, { timeout: 300_000 });
      const { output = '', message, log, advice, note } = JSON.parse(text);
      return { output: stripAnsi(output), error: isError ? message : undefined, log: stripAnsi(log ?? ''), advice, note };
    };
  };
  assert.deepEqual(await tryRows(rowsOf(table, part, parts, 'server'), on, whyUnavailable), []);
}

// four servers side by side.
export const inParts = (t, run, parts = 4) => Promise.all(Array.from({ length: parts }, (_, index) => (
  t.test(`part ${index + 1} of ${parts}`, { timeout: 600_000 }, t => run(t, index + 1, parts)))));
