// the commands of the page's own suite (src/lib/rizin/__tests__/typedCommands.test.ts), typed through the command tool.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { stripAnsi } from '../dist/command.js';
import { workspace } from './client.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_WASM_DIR } = process.env;
const skip = !RZWEB_WASM_DIR || !fixtures;
const cases = JSON.parse(readFileSync(new URL('typed-commands.json', import.meta.url), 'utf8'));
const pattern = text => { const [, flags = '', source] = /^(?:\(\?(\w)\))?([\s\S]*)$/.exec(text); return new RegExp(source, flags); };

async function open(t, file) {
  const { client, call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: file.startsWith('formats/') ? join(import.meta.dirname, file) : join(fixtures, file) });
  const run = async command => {
    const { content: [{ text }], isError } = await client.callTool({ name: 'command', arguments: { context_id, command } });
    const answer = JSON.parse(text);
    return { ...answer, isError: Boolean(isError), output: stripAnsi(answer.output ?? '') };
  };
  await run('aaa');
  return { context_id, call, run };
}

for (const [file, rows] of Map.groupBy(cases, ({ file = 'tiny' }) => file.split(' ')[0])) test('every command typed on ' + file + ' does what its help says', { skip, timeout: 600000 }, async t => {
  const { run } = await open(t, file), wrong = [];
  for (const { call, sees, before = [], after } of rows) {
    for (const command of before) await run(command);
    const answer = await run(call), shown = after ? await run(after) : answer;
    if (answer.isError || /ERROR/.test(answer.log) || !pattern(sees).test(shown.output)) wrong.push(`${call}: ${[answer.message, answer.log, shown.output.slice(0, 200)].filter(Boolean).join(' | ')}`);
    if (after && answer.note && !/\$\?/.test(answer.note)) wrong.push(`${call}: ${answer.note}`);
  }
  assert.deepEqual(wrong, []);
});

test('an answer without text says why, and what cannot run here says what does the same', { skip, timeout: 300000 }, async t => {
  const { context_id, call, run } = await open(t, 'tiny');
  assert.deepEqual([(await run('afl~nowhere')).note, (await run('%== main main')).note], ['No line is left after the filter.', 'The result is in $?, `%v` shows it.']);
  const silent = await run('f typed @ main+2');
  assert.deepEqual([silent.isError, silent.log, silent.note], [false, undefined, undefined]);
  for (const command of ['q', 'dc', '!ls', 'R!', 'Vpp']) {
    const { isError, message } = await run(command);
    assert.ok(isError && /^[A-Z].*\.$/.test(message) && !/ERROR|does not exist/.test(message), command + ': ' + message);
  }
  const [help] = (await call('command_help', { context_id, query: 'dc', limit: 1 })).items;
  assert.deepEqual([help.name, help.summary.startsWith('Not possible here. '), help.description.includes('`aec` continues the emulation')], ['dc', true, true]);
});
