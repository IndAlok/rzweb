import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { workspace } from './client.mjs';
import { inParts, skip, typeCommands } from './command-suite.mjs';

test('every command of commands.json does through the local server what its row says', { skip, concurrency: true }, t => inParts(t, async (t, ...part) => {
  const { client, call } = await workspace(t, true, true);
  await typeCommands(call, client, undefined, ...part);
}));

test('an answer without text says why, and what cannot run here says what does the same', { skip, timeout: 300000 }, async t => {
  const { client, call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'tiny') });
  await call('analysis_start', { context_id, depth: 2 });
  const run = async command => {
    const { content: [{ text }], isError } = await client.callTool({ name: 'command', arguments: { context_id, command } });
    return { ...JSON.parse(text), isError: Boolean(isError) };
  };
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
