import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faults, pattern, rowsOf, tryRows } from './command-kit.mjs';

const why = () => 'No process can run here.';
const answers = change => {
  let name = '';
  return async line => {
    if (change?.[line]) return change[line];
    if (line === 'names') return { output: 'main\n' + name };
    if (line === 'name two') return name = 'two\n', { output: '' };
    if (line === 'dc') return { output: '', error: why() };
    return { output: '', error: 'Command failed' };
  };
};
const list = { command: 'names', call: 'names', file: 'tiny', sees: '(?m)^main$', verdict: 'works' };
const name = { command: 'name', call: 'name two', file: 'tiny', after: 'names', sees: '(?m)^two$', verdict: 'works' };
const debug = { command: 'dc', call: 'dc', file: 'tiny', verdict: 'not here' };

test('a row passes when the answer or the effect is seen', async () => {
  for (const row of [list, name, debug]) assert.deepEqual(await faults(row, answers(), why), [], row.command);
  assert.ok(pattern('(?m)^b$').test('a\nb\nc'));
});

test('a row can name the line of the log that belongs to its answer', async () => {
  const loud = answers({ names: { output: 'main\n', log: 'ERROR: half of it' } });
  assert.deepEqual(await faults({ ...list, log: 'half of it' }, loud, why), []);
});

test('a wrong answer, silence, an error in the log and a missing reason are found', async () => {
  const broken = [
    [list, { names: { output: 'mein\n' } }, /expected/], [list, { names: { output: '' } }, /expected/],
    [list, { names: { output: 'main\n', log: 'ERROR: half of it' } }, /half of it/], [list, { names: { output: '', error: 'Command failed' } }, /Command failed/],
    [list, { names: { output: 'mein\n'.repeat(80) + 'the end\n' } }, /the end/],
    [name, { 'name two': { output: '' } }, /expected/], [name, { names: { output: 'two\n' } }, /says the same before/],
    [name, { 'name two': { output: '', note: 'Nothing was found.' } }, /Nothing was found/],
    [debug, { dc: { output: '', error: 'Command failed' } }, /does not say why/], [debug, { dc: { output: 'ran' } }, /no error/],
    [{ ...list, log: 'four lines' }, {}, /does not say: four lines/], [{ ...list, log: 'half' }, { names: { output: 'main\n', log: 'ERROR: other' } }, /other/],
    [{ ...name, refused: 'gone' }, {}, /is not refused with "gone": no error/],
    [{ ...list, step: 'aei' }, {}, /does not name the step/],
  ];
  for (const [row, change, says] of broken) assert.match((await faults(row, answers(change), why)).join(), says);
});

test('a row that fails after others is tried alone, and one that fails alone is reported', async () => {
  let opened = 0;
  const open = async () => (opened++, answers());
  assert.deepEqual([await tryRows([name, name, list], open, why), opened], [[], 2]);
  assert.deepEqual(await tryRows([list, { ...list, command: 'lost', call: 'lost' }], open, why), ['lost on tiny: lost: Command failed | lost answers "", expected (?m)^main$']);
});

test('what a call takes away has to be refused afterwards', async () => {
  let there = true;
  const run = async line => line === 'close' ? (there = false, { output: '' }) : there ? { output: 'open' } : { output: '', error: 'nothing is open' };
  assert.deepEqual(await faults({ command: 'close', call: 'close', after: 'show', refused: 'nothing is open', verdict: 'works' }, run, why), []);
});

test('the parts hold every row once, except the open ones', () => {
  const table = [...'abcdefg'].map((command, index) => ({ command, file: index % 2 ? 'x' : 'y', verdict: index === 3 ? 'open' : 'works' }));
  const parts = [1, 2].flatMap(part => rowsOf(table, part, 2));
  assert.deepEqual(parts.map(row => row.command).sort(), ['a', 'b', 'c', 'e', 'f', 'g']);
  assert.deepEqual(rowsOf([{ ...list, only: 'page' }], 1, 1, 'server'), []);
  assert.deepEqual(rowsOf(table).map(row => row.file), ['x', 'x', 'y', 'y', 'y', 'y']);
});
