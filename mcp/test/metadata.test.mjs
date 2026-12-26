// what a file says about itself, and what a user adds to it, through the sdk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { later, workspace } from './client.mjs';

const { RZWEB_WASM_DIR, RZWEB_FIXTURES = '', RZWEB_NATIVE } = process.env;
const sample = name => join(RZWEB_FIXTURES, name);
const without = (...names) => ({ skip: !RZWEB_WASM_DIR || !RZWEB_NATIVE || names.some(name => !existsSync(sample(name))) });
// the last command of the official release, as json.
const native = (name, ...commands) => {
  const marker = '__answer__';
  const args = [...commands.slice(0, -1), 'echo ' + marker, commands[commands.length - 1]].flatMap(command => ['-c', command]);
  const output = execFileSync(RZWEB_NATIVE, ['-N', '-qq', '-e', 'scr.color=0', ...args, sample(name)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(output.split(marker)[1].replace(/:(\d{16,})/g, ':"$1"'));
};

const opener = call => async name => ({ context_id: (await call('context_create', { path: sample(name) })).context_id });

test('records tell where they come from and give no file offset for places outside of the file', without('fixture.nes', 'debug-pie'), async t => {
  const { call } = await workspace(t);
  const open = opener(call);
  const { context_id } = await open('fixture.nes');
  const [register] = (await call('list_records', { context_id, table: 'isj', query: 'PPU_CTRL_REG1' })).items;
  assert.deepEqual([register.address, register.file_offset, register.record.paddr], ['0x2000', null, 8192]);
  const { hits: [hit] } = await call('search_records', { context_id, domain: 'symbols', query: 'PPU_CTRL_REG1' });
  assert.deepEqual([hit.address, hit.offset], ['0x2000', undefined]);
  const program = await open('debug-pie');
  const symbols = await call('list_records', { ...program, table: 'isj', query: 'main' });
  assert.equal(symbols.source, 'Read from the file');
  const main = symbols.items.find(row => row.record.name === 'main');
  assert.equal(main.file_offset, main.record.paddr);
  assert.match((await call('list_records', { ...program, table: 'axlj' })).source, /analysis/);
});

test('binary_info names versions and notes', without('debug-pie', 'pe64.exe'), async t => {
  const { call } = await workspace(t);
  const open = opener(call);
  const program = await open('debug-pie');
  const { bin, versions, notes } = await call('binary_info', program);
  assert.deepEqual(bin, native('debug-pie', 'ij').bin);
  assert.deepEqual(versions, { needed: [{ library: 'libc.so.6', versions: ['GLIBC_2.2.5', 'GLIBC_2.34'] }], defined: [] });
  assert.deepEqual(notes.map(note => note.value), [undefined, 'aca988d1a633d8c0ae4d85763de9e06765aaedb9', 'Linux 3.2.0']);
  const windows = await open('pe64.exe');
  assert.equal((await call('binary_info', windows)).notes, undefined);
});

test('binary_info reads the version resource of a windows program', without('versions.exe'), async t => {
  const { call } = await workspace(t);
  const open = opener(call);
  const { versions } = await call('binary_info', await open('versions.exe'));
  const { VS_FIXEDFILEINFO: fixed, StringTable: strings } = native('versions.exe', 'iVj');
  assert.deepEqual(versions, { needed: [], defined: [], fixed, strings });
  assert.equal(strings.ProductName, 'café 東京');
});

test('a class lists its members with their places, before and after the analysis', without('classes', 'classes-stripped'), async t => {
  const { call } = await workspace(t);
  const open = opener(call);
  const { context_id } = await open('classes');
  const members = async (table, name, on = { context_id }) => {
    const { items } = await call('list_records', { ...on, table, limit: 250 });
    return items.find(({ record }) => (record.classname ?? record.name) === name)?.members;
  };
  const listed = await members('icj', 'Square');
  const methods = native('classes', 'icj').find(row => row.classname === 'Square').methods;
  assert.deepEqual(listed.map(row => [row.kind, row.name, row.address]), methods.map(row => ['method', row.name, '0x' + row.addr.toString(16)]));
  assert.equal((await call('list_records', { context_id, table: 'icj', query: 'Square' })).items[0].address, null);
  const stripped = await open('classes-stripped');
  assert.equal((await call('list_records', { ...stripped, table: 'aclj' })).total, 0);
  await call('analysis_start', { ...stripped, depth: 2 });
  const recovered = native('classes-stripped', 'aaa', 'aclj').find(row => row.name === 'Square');
  assert.deepEqual((await members('aclj', 'Square', stripped)).map(row => [row.kind, row.name, row.address]), [
    ...recovered.bases.map(row => ['base', row.name, null]), ...recovered.vtables.map(row => ['vtable', 'vtable', '0x' + row.addr.toString(16)]),
    ...recovered.methods.map(row => ['method', row.name, '0x' + row.addr.toString(16)]),
  ]);
});

test('c++ functions are opened and edited under their own names', without('classes'), async t => {
  const { call } = await workspace(t, true);
  const context = await opener(call)('classes');
  await call('analysis_start', { ...context, depth: 2 });
  const name = 'geo::total(Shape const&, unsigned long)';
  const inspected = await call('inspect_type', { ...context, category: 'callable', name });
  assert.deepEqual(inspected.record, native('classes', 'aaa', "tfj '" + name + "'"));
  const address = '0x401136';
  const edit = (at, change, failure) => call('edit_function_analysis', { ...context, address: at, change }, failure);
  const read = async at => (await call('describe_location', { ...context, address: at, kind: 'function' }));
  const { prototype } = await read(address);
  const parameters = [prototype.parameters[0], { name: 'count', type: 'unsigned int' }];
  await edit(address, { kind: 'prototype', ...prototype, parameters });
  await call('context_close', context);
  const after = await read(address);
  assert.deepEqual([after.record.name, after.prototype], ['dbg.' + name, { ...prototype, parameters }]);

  await edit(address, { kind: 'remove' });
  assert.equal((await edit(address, { kind: 'create', name: 'fcn.00401136' })).function.record.name, 'fcn.00401136');
  await edit(address, { kind: 'remove' });
  assert.match((await edit(address, { kind: 'create', name: ' two words' }, true)).detail, /no blank at its start/);
  assert.equal((await edit(address, { kind: 'create', name: 'two words' })).function.record.name, 'two words');
});

test('variables take arrays and callbacks, and headers can include each other', without('tiny'), async t => {
  const { call } = await workspace(t, true);
  const context = await opener(call)('tiny');
  await call('analysis_start', { ...context, depth: 1 });
  const load = (change, failure) => call('edit_type', { ...context, change: { kind: 'import', ...change } }, failure);
  const point = { name: 'point.h', text: '#ifndef POINT\n#define POINT\n#define COUNT 4\nstruct point { char tag; int x; };\n#endif\n' };
  const shape = { name: 'shape.h', text: '#include <stddef.h>\n#include "point.h"\nstruct shape { struct point at[COUNT]; };\n' };
  assert.match((await load({ files: [shape] }, true)).detail, /Choose these files too.*point\.h \(shape\.h:2\)/);
  assert.match((await load({ files: [{ name: 'a.h', text: 'int a;\n#if X > 2\n#endif' }] }, true)).detail, /^a\.h:2: /);
  assert.match((await load({}, true)).detail, /as source or as files/);
  assert.equal((await load({ source: 'struct a { int x; ' }, true)).detail, 'Invalid C declaration on line 1');
  assert.equal((await load({ source: '/* later */' }, true)).detail, 'Enter at least one C declaration.');
  assert.equal((await call('list_records', { ...context, table: 'tsj', query: 'point' })).total, 0);
  const receipt = await load({ files: [shape, point] });
  assert.deepEqual([receipt.types, receipt.left_out], [['point', 'shape'], ['<stddef.h> (shape.h:1)']]);
  const { layout, size } = await call('inspect_type', { ...context, category: 'type', name: 'shape' });
  assert.deepEqual([layout.map(member => [member.name, member.offset, member.size]), size], [[['at', 0, 32]], 32]);

  const { address, variables } = await call('describe_location', { ...context, address: '0x401106', kind: 'function' });
  const { name } = variables.find(variable => !variable.arg);
  const retype = (type, failure) => call('edit_function_analysis', { ...context, address, change: { kind: 'variable-type', name, type } }, failure);
  const stored = receipt => receipt.function.variables.find(variable => variable.name === name).type;
  for (const type of ['struct point [2]', 'char [16]']) assert.equal(stored(await retype(type)), type);
  assert.match(stored(await retype('int (*)(int)')), /^int \(\*\w+\)\(int \w+\)$/);
  assert.match((await retype('struct nope', true)).detail, /does not know the type struct nope/);
});

test('an imported structure stays at its data and comes back with its revision', without('layouts'), async t => {
  const { call } = await workspace(t, true);
  const context = await opener(call)('layouts');
  await call('analysis_start', { ...context, depth: 2 });
  const { id: started } = await call('context_checkpoint', context);
  const spot = 'enum shade { DARK = 1, PALE = 4 };\nstruct spot { short x; int y; };\ntypedef int (*handler)(struct spot *at, enum shade tone);\n';
  const entry = 'union number { unsigned char bytes[8]; double real; unsigned int word; };\nstruct entry {\n  char tag;\n  struct spot at;\n  enum shade tone;\n' +
    '  uint32_t kind : 3;\n  uint32_t level : 5;\n  uint32_t code : 12;\n  handler run;\n  union number value;\n  unsigned short codes[4];\n  char last;\n};\n';
  const reference = command => native('layouts', 'aaa', 'td "' + (spot + entry).replace(/\n */g, ' ') + '"', 'avgt first "struct entry"',
    'afs "int sym.dispatch(struct entry *item, enum shade tone)" @ sym.dispatch', command);
  const typed = async () => (await call('list_records', { ...context, table: 'avglj' })).items.map(({ record }) => record);
  const { addr: address } = (await typed()).find(({ name }) => name === 'first');
  const [{ address: dispatch }] = (await call('list_functions', { ...context, query: 'dispatch' })).items;
  const place = (at, change, failure) => call('edit_typed_address', { ...context, address: at, change }, failure);
  assert.match((await place(address, { kind: 'set', type: 'struct entry' }, true)).detail, /does not know the size of struct entry/);
  for (const type of ['toString', 'constructor']) assert.match((await place(address, { kind: 'set', type }, true)).detail, new RegExp(`does not know the (?:size of|type) ${type}`));
  await call('edit_type', { ...context, change: { kind: 'import', files: [
    { name: 'spot.h', text: '#pragma once\n' + spot }, { name: 'entry.h', text: '#include "spot.h"\n' + entry }] } });
  const { before, after, changed } = await place(address, { kind: 'set', type: 'struct entry' });
  assert.deepEqual([changed, before.type, after], [true, 'uint8_t [56]', { name: 'first', type: 'struct entry', address }]);
  const { revision_id: finished } = await call('edit_function_analysis', { ...context, address: dispatch, change: { kind: 'prototype', returns: 'int',
    parameters: [{ name: 'item', type: 'struct entry *' }, { name: 'tone', type: 'enum shade' }] } });

  const inspect = (name, at) => call('inspect_type', { ...context, category: 'type', name, ...(at && { address: at }) });
  const same = async () => {
    assert.deepEqual(await typed(), reference('avglj'));
    const { size, values, members } = await inspect('entry', address);
    assert.deepEqual([size, members], [56, reference('tsj entry')]);
    assert.deepEqual(values.map(({ name, offset, bit = 0, value }) => [name, offset, bit, value]), [
      ['tag', 0, 0, '"a"'], ['at.x', 4, 0, '3'], ['at.y', 8, 0, '-4'], ['tone', 12, 0, 'PALE'],
      ['kind', 16, 0, '5'], ['level', 16, 3, '17'], ['code', 17, 0, '1000'], ['run', 24, 0, '0x401126'],
      ['value.bytes', 32, 0, '[0, 0, 0, 0, 0, 0, 248, 63]'], ['value.real', 32, 0, '1.5'], ['value.word', 32, 0, '0'],
      ['codes', 40, 0, '[1, 2, 3, 4]'], ['last', 48, 0, '"z"']]);
    assert.deepEqual((await inspect('shade')).members, reference('tej shade'));
    const { record } = await call('describe_location', { ...context, address: dispatch, kind: 'function' });
    // rizin 0.10 drops the return type of a function that debug information names without its prefix.
    assert.equal(record.signature, (later ? 'int ' : '') + reference('afij @ sym.dispatch')[0].signature);
  };
  await same();
  const restore = revision_id => call('context_restore_revision', { ...context, revision_id });
  await restore(started);
  assert.equal((await typed()).find(({ name }) => name === 'first').type, 'uint8_t [56]');
  assert.equal((await call('list_records', { ...context, table: 'tsj', query: 'entry' })).items.some(({ record }) => record.name === 'entry'), false);
  await restore(finished);
  await same();

  // the listing shows the same values in one row and goes on behind them.
  const { values } = await inspect('entry', address);
  const behind = offset => '0x' + (BigInt(address) + BigInt(offset)).toString(16);
  const { rows, next } = await call('disasm', { ...context, address, count: 2 });
  assert.deepEqual([rows.length, rows[0].data, next], [1, true, behind(56)]);
  assert.equal(rows[0].text, ['(struct entry first)', ...values.map(({ name, offset, bits, value }) =>
    behind(offset).replace('0x', '0x00') + ' : ' + name + ' = ' + value + (bits ? ' (' + bits + '-bit)' : ''))].join('\n'));
  const scratch = (await typed()).find(({ name }) => name === 'scratch').addr;
  const inside = '0x' + (BigInt(scratch) + 8n).toString(16);
  assert.match((await place(inside, { kind: 'set', type: 'int' }, true)).detail, /4 bytes at \w+ overlap scratch \(uint8_t \[64\]\)/);
  assert.deepEqual((await place(scratch, { kind: 'remove' })).after, null);
  assert.deepEqual((await place(inside, { kind: 'set', type: 'int', name: 'count' })).after, { name: 'count', type: 'int', address: inside });
  assert.equal((await place(inside, { kind: 'set', type: 'int' })).changed, false);
  const { log } = await call('context_get', context);
  assert.deepEqual(log.items.slice(0, 2).map(({ text }) => text), [`Type at ${inside}: int count`, `Type scratch removed at ${scratch}`]);
});

test('marks and highlights belong to the revision that made them', without('tables'), async t => {
  const { call, client } = await workspace(t, true);
  const context = await opener(call)('tables');
  await call('analysis_start', { ...context, depth: 1 });
  const { id: before } = await call('context_checkpoint', context);
  const change = (address, change, failure) => call('edit_decode_overrides', { ...context, address, change }, failure);
  assert.match((await change('0x40201f', { kind: 'mark-data', bytes: 8 }, true)).detail, /overlaps the text "east" at 0x40201e/);
  await change('0x402012', { kind: 'clear-data' });
  const { overrides } = await change('0x402012', { kind: 'mark-string', encoding: '8bit', bytes: 4 });
  assert.deepEqual(overrides.data.map(({ size, type, name }) => [size, type, name]), [[4, 'Cs', 'nort']]);
  await change('0x402040', { kind: 'mark-items', size: 4, count: 2 });
  await change('0x402050', { kind: 'mark-format', format: 'x4d2 id count' });
  const { revision_id: after } = await call('set_highlight', { ...context, address: '0x401107', color: 'green' });
  assert.equal((await call('set_highlight', { ...context, address: '0x401107', color: 'green' })).changed, false);
  assert.ok((await client.callTool({ name: 'set_highlight', arguments: { ...context, address: '0x401107', color: 'purple' } })).isError);

  const shown = async () => {
    const at = async (address, count) => (await call('disasm', { ...context, address, count })).rows.map(row => row.text);
    const { items, source } = await call('list_records', { ...context, table: 'ecHj', query: 'green' });
    const marks = async (table, query) => (await call('list_records', { ...context, table, query })).items.map(({ address, record }) => [address, record.name]);
    return { source, lights: items.map(({ address, record }) => [address, record.color]), marks: [...await marks('Cslj', 'nort'), ...await marks('Cflj')],
      text: [...await at('0x402012', 1), ...await at('0x402040', 2), ...await at('0x402050', 1)] };
  };
  const now = await shown();
  assert.deepEqual(now, { source: 'Set by you for single instructions', lights: [['0x401107', 'green']],
    marks: [['0x402012', 'nort'], ['0x402050', 'x4d2 id count']], text: [
    '.string "nort" ; len=4', '.dword 0x0000006c', '.dword 0xfffff0de',
    'pf x4d2 id count # size=6\n0x00402050 :    id = 0x00000014 [LE]\n0x00402054 : count = 0 [LE]'] });
  const restore = revision_id => call('context_restore_revision', { ...context, revision_id });
  await restore(before);
  const old = await shown();
  assert.deepEqual([old.text[0], old.lights, old.marks], ['.string "north" ; len=6', [], [['0x402012', 'north']]]);
  await restore(after);
  assert.deepEqual(await shown(), now);
  assert.equal((await call('set_highlight', { ...context, address: '0x401107', color: null })).previous, 'green');
  const { log } = await call('context_get', context);
  assert.deepEqual(log.items.slice(0, 8).map(({ text }) => text), ['Highlight removed at 0x401107', 'Restored: Highlight at 0x401107: green',
    'Restored: an earlier revision', 'Highlight at 0x401107: green', 'Record marked at 0x402050: x4d2 id count',
    '2 numbers of 4 bytes marked at 0x402040', 'Text marked at 0x402012: nort', 'Mark removed at 0x402012']);
});

test('a search finds a symbol by the name that was written into the file', without('tiny'), async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: sample('tiny') });
  const at = readFileSync(sample('tiny')).indexOf('\0inc\0') + 1;
  const found = async query => (await call('search_records', { context_id, domain: 'symbols', query, exact: true })).total;
  assert.deepEqual([await found('inc'), await found('new')], [1, 0]);
  await call('command', { context_id, command: `e io.va=false;w new @ ${at};e io.va=true` });
  assert.deepEqual([await found('inc'), await found('new')], [0, 1]);
});

test('a changed header is in the tables and the file info of the next question', without('tiny'), async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: sample('tiny') });
  const entry = async () => (await call('list_records', { context_id, table: 'iej' })).items[0].address;
  const [{ vaddr }] = native('tiny', 'iej');
  assert.equal(BigInt(await entry()), BigInt(vaddr));
  await call('command', { context_id, command: 'CCu kept @ ' + vaddr });
  await call('command', { context_id, command: 'e io.va=false;wx 30 @ 0x18;e io.va=true' });
  assert.equal(BigInt(await entry()), BigInt(vaddr) + 0x10n);
  await call('command', { context_id, command: 'e io.va=false;wx b7 @ 0x12;e io.va=true' });
  assert.match(JSON.stringify(await call('binary_info', { context_id })), /aarch64|arm/i);
  assert.match(JSON.stringify(await call('command', { context_id, command: 'CC. @ ' + vaddr })), /kept/);
});
