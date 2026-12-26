import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { later, workspace } from './client.mjs';

const fixtures = process.env.RZWEB_FIXTURES;
const skip = !process.env.RZWEB_WASM_DIR || !fixtures;

async function project(t, call) {
  call ??= (await workspace(t, true, true)).call;
  const { context_id } = await call('context_create', { path: join(fixtures, 'stripped') });
  return {
    call: (name, args, failure) => call(name, { context_id, ...args }, failure),
    refuse: async args => {
      const { code, message } = await call('analysis_start', { context_id, ...args }, true);
      assert.equal(code, 'invalid-argument');
      return message;
    },
    analyze: args => call('analysis_start', { context_id, ...args }),
    starts: async () => (await call('list_functions', { context_id, limit: 100 })).items.map(row => row.address),
  };
}

test('an analysis says what each step took and found', { skip }, async t => {
  const { call, analyze } = await project(t);
  const first = await analyze({ depth: 1 });
  const [aa] = first.steps;
  assert.deepEqual([aa.id, aa.functions, aa.references], ['aa', 6, later ? 19 : 17]);
  assert.ok(Number.isInteger(aa.milliseconds) && aa.coverage > 0 && aa.coverage < 100);
  assert.deepEqual([first.before.functions, first.functions, first.missing], [0, 6, undefined]);
  const deeper = await analyze({ depth: 3 });
  assert.deepEqual([deeper.phases, deeper.before.functions, deeper.functions, deeper.references], [['aaa', 'aaaa'], 6, 9, later ? 30 : 31]);
  assert.deepEqual(deeper.steps.map(step => step.functions), [7, 9]);
  assert.deepEqual((await analyze({ depth: 3 })).phases, []);
  const again = await analyze({ depth: 2, again: true });
  assert.deepEqual([again.phases, again.depth, again.functions], [['aa', 'aaa'], 3, 9]);
  const { log, revisions } = await call('context_get');
  assert.match(log.items.at(-2).text, new RegExp(`^Analysis: aaa, aaaa\\. 9 functions, ${later ? 30 : 31} references, \\d+% of the code in functions\\. Took `));
  assert.equal(revisions.at(-1).change, log.items.at(-1).text);
});

test('single passes run after the ones they need, also on a part of the code', { skip }, async t => {
  const { analyze, refuse, starts } = await project(t);
  const names = await analyze({ passes: ['aan'] });
  assert.deepEqual([names.phases, names.depth], [['aa', 'aar', 'aan'], 1]);
  assert.match(names.missing, /^Still missing: functions that only calls lead to, .* \(aaa\)\.$/);
  const found = await starts();
  const part = await analyze({ passes: ['aap'], range: { from: '0x1139', to: '0x1165' } });
  assert.deepEqual([part.phases, part.functions], [['aap'], 7]);
  assert.deepEqual((await starts()).filter(at => !found.includes(at)), ['0x1139']);
  assert.match(await refuse({ passes: ['aap', 'aaft'], range: { from: '0x1139', to: '0x1165' } }), /aaft cannot be limited to a range/);
  assert.match(await refuse({ range: { from: '0x1139', to: '0x9000' } }), /must fit inside executable mappings/);
  assert.match(await refuse({ range: { from: '0x1139', to: '0xffffffffffffffff' } }), /must fit inside executable mappings/);
  assert.match(await refuse({ passes: ['aap'], depth: 2 }), /either depth or passes/);
});

test('removed functions stay away from later runs until they are created again', { skip }, async t => {
  const { call, analyze, starts } = await project(t);
  await analyze({ depth: 1 });
  await call('edit_function_analysis', { address: '0x1080', change: { kind: 'remove' } });
  await call('command', { command: 'af- @ 0x10f0' });
  await call('context_close');
  const deeper = await analyze({ depth: 3 });
  assert.deepEqual(deeper.steps.map(step => step.removed_again), [['0x1080', '0x10f0'], ['0x1080', '0x10f0']]);
  assert.deepEqual((await starts()).filter(at => ['0x1080', '0x10f0'].includes(at)), []);
  await call('edit_function_analysis', { address: '0x1080', change: { kind: 'create', name: 'main' } });
  const again = await analyze({ depth: 3, again: true });
  assert.ok(again.steps.every(step => step.removed_again.join() === '0x10f0'));
  assert.deepEqual((await starts()).filter(at => ['0x1080', '0x10f0'].includes(at)), ['0x1080']);
});

test('the same recipe ends in the same state from raw commands and analysis_start', { skip }, async t => {
  const { call: tools } = await workspace(t, true, true);
  const ends = [];
  for (const way of ['start', 'commands', 'one line']) {
    const { call, analyze, starts } = await project(t, tools);
    const command = (text, failure) => call('command', { command: text }, failure);
    const depth = async () => (await call('context_get')).achievedDepth ?? 0;
    if (way === 'start') await analyze({ depth: 2 });
    if (way === 'one line') await command('aa; aaa; afn renamed @ entry0');
    if (way === 'commands') {
      const seen = [];
      for (const text of ['aaa', 'aa; nosuch', 'echo "aa; aa"', 'aa', 'aaa', 'afl']) {
        await command(text, text.includes('nosuch'));
        seen.push(await depth());
      }
      assert.deepEqual(seen, [0, 0, 0, 1, 2, 2]);
    }
    if (way !== 'one line') await command('afn renamed @ entry0');
    ends.push([await depth(), (await analyze({ depth: 2 })).phases, await starts()]);
    if (way === 'one line') {
      await command('aaa; wx 90 @ entry0');
      assert.equal(await depth(), 0);
      await command('wx 91 @ entry0; aa');
      assert.equal(await depth(), 1);
    }
  }
  assert.deepEqual(ends[0].slice(0, 2), [2, []]);
  assert.deepEqual(ends.slice(1), [ends[0], ends[0]]);
});

test('a line that analyzes and writes changes only the bytes it names', { skip }, async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny') });
  const run = async command => (await call('command', { context_id, command })).output.trim();
  const [main, data] = [0x401115, Number(await run('%v section..data'))];
  const bytes = () => run('p8 4 @ section..data');
  const before = await bytes();
  // main writes into the data section and returns.
  const code = Buffer.from('c705000000006300cc00c3', 'hex');
  code.writeInt32LE(data - (main + 10), 2);
  await run(`wx ${code.toString('hex')} @ ${main}`);
  await run(`aa; aaa; wx 90 @ ${main + code.length}`);
  assert.equal(await run(`p8 12 @ ${main}`), code.toString('hex') + '90');
  assert.equal(await bytes(), before);
});

test('a command that has nothing to show says what to do first', { skip }, async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'tiny') });
  const advice = async (command, failure) => (await call('command', { context_id, command }, failure)).advice;
  assert.equal(await advice('afl'), 'No functions are known. The file is not analyzed yet, aaa does that.');
  await call('command', { context_id, command: 'aaa' });
  assert.equal(await advice('afl'), undefined);
  assert.match(await advice('an @ main', true), /uses no name\. an <name> gives one/);
});

test('a listing that passes a bits hint leaves the decoder of the next command alone', { skip }, async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'functions.elf') });
  const ask = async command => (await call('command', { context_id, command })).output.trim();
  await ask('aa; afB 32 @ main');
  assert.equal(await ask('afi @ main~bits'), 'bits: 32');
  assert.equal(await ask('e asm.bits'), '64');
  await ask('afvrs rdi 0x400254 @ sym.choose');
  assert.match(await ask('afvW @ sym.choose'), /0x400254/);
  await ask('e asm.bits=32');
  assert.equal(await ask('e asm.bits'), '32');
});
