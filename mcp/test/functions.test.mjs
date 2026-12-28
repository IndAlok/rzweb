import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { readProject, writeProject } from '../dist/projectBundle.js';
import { editSection } from '../dist/revision.js';
import { hostileElf } from '../../scripts/hostile-elf.mjs';
import { later, workspace } from './client.mjs';
import { needs } from './needs.mjs';

const skip = needs('RZWEB_WASM_DIR');
const target = { arch: 'x86', bits: 64, bigEndian: false, base: '0x1000' };
const calls = '554889e54883ec10897dfc8b7dfce81500000089c7e829000000554889e5eb02112274039090c3c3'
  + '554889e5897dfc837dfc057e07b8010000005dc3b8020000005dc3b83c0000000f05f4b807000000c3';
// lea rax, [0x1014]; add rax, 0; jmp rax; three bytes of data; mov eax, 60; syscall; ret
const indirect = '554889e5488d05090000004883c000ffe0112233b83c0000000f05c3';

async function project(t, hex) {
  const { root, call } = await workspace(t, true);
  const path = join(root, 'code.bin');
  await writeFile(path, Buffer.from(hex, 'hex'));
  const { context_id } = await call('context_create', { path, target });
  return {
    call: (name, args) => call(name, { context_id, ...args }),
    reopen: () => call('context_close', { context_id }),
    edit: (address, change, failure) => call('edit_function_analysis', { context_id, address, change }, failure),
    override: (change, address = '0x100f', failure) => call('edit_decode_overrides', { context_id, address, change }, failure),
    list: async table => (await call('list_records', { context_id, table })).items.map(({ address, record: { addr, offset, ...record } }) => [address, record]),
    types: source => call('edit_type', { context_id, change: { kind: 'import', source } }),
    comment: (address, text) => call('set_comment', { context_id, address, text }),
    references: async address => (await call('xrefs', { context_id, address })).from.map(row => row.address),
    read: address => call('describe_location', { context_id, address, kind: 'function' }),
  };
}

test('a function whose name has lost signs has the one of the file beside it, and is found by it', { skip }, async t => {
  const { root, call } = await workspace(t, true);
  const path = join(root, 'signs.elf');
  await writeFile(path, hostileElf(['計算', '計算二', 'größe', 'حساب', 'Foo<int>(char)', 'plain_name']));
  const { context_id } = await call('context_create', { path });
  await call('analysis_start', { context_id });
  const spaces = async () => (await call('list_flags', { context_id })).spaces.map(({ name }) => name);
  const before = await spaces();
  const { items } = await call('list_functions', { context_id, limit: 100 });
  assert.deepEqual(items.map(({ name, original }) => [name, original]), [['entry0', undefined], ['sym.', '計算'], ['sym._0x401060', '計算二'], ['sym.gr____e', 'größe'],
    ['sym._0x401080', 'حساب'], ['sym.Foo_int__char', 'Foo<int>(char)'], ['sym.plain_name', undefined]]);
  assert.deepEqual(await spaces(), before);
  const found = async query => (await call('list_functions', { context_id, query })).items.map(({ name }) => name);
  assert.deepEqual([await found('GRÖSSE'), await found('GRÖße'), await found('gr____e')], [[], ['sym.gr____e'], ['sym.gr____e']]);
  await call('rename_function', { context_id, address: items[1].address, name: 'compute' });
  assert.deepEqual((await call('list_functions', { context_id, query: 'compute' })).items.map(({ name, original }) => [name, original]), [['compute', undefined]]);
});

test('a name in a project stays a name while a function returns again', { skip }, async t => {
  const { root, call } = await workspace(t, true);
  const [path, saved] = [join(root, 'code.bin'), join(root, 'named.rzwebprj')];
  await writeFile(path, Buffer.from(calls, 'hex'));
  const { context_id } = await call('context_create', { path, target });
  await call('edit_function_analysis', { context_id, address: '0x1043', change: { kind: 'create', name: 'leave' } });
  await call('edit_type', { context_id, change: { kind: 'import', source: 'void leave(void);' } });
  await call('edit_function_analysis', { context_id, address: '0x1043', change: { kind: 'no-return', value: true } });
  await call('context_export_bundle', { context_id, path: saved });
  const { binary, rzdb, metadata } = await readProject(await readFile(saved));
  const name = 'leave;f own 1 64';
  const named = editSection(editSection(rzdb, '/core/analysis/functions', text => text.replaceAll('"name":"leave"', `"name":"${name}"`)),
    '/core/analysis/callables', text => text.replace(/^leave=func$/m, name + '=func').replace(/^func\.leave\./gm, `func.${name}.`) + `func.${name}.noreturn=true\n`);
  await writeFile(saved, await writeProject('named', binary, named, metadata));
  const other = await call('context_import', { path: saved });
  const { function: { record } } = await call('edit_function_analysis', { ...other, address: '0x1043', change: { kind: 'no-return', value: false } });
  assert.deepEqual([record.name, record.noreturn], [name, false]);
  assert.doesNotMatch(JSON.stringify(await call('list_flags', other)), /"own"/);
});

test('a parameter in a project can have any name', { skip }, async t => {
  const { root, call } = await workspace(t, true);
  const saved = join(root, 'named.rzwebprj');
  const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'functions.elf') });
  await call('analysis_start', { context_id, depth: 2 });
  await call('context_export_bundle', { context_id, path: saved });
  const { binary, rzdb, metadata, extras } = await readProject(await readFile(saved));
  for (const name of ['(', '(a+)+$|' + 'a'.repeat(40) + '!']) {
    const named = editSection(rzdb, '/core/analysis/functions', text => text.replace(/"vars":\[[^\]]*\]/g, row => row.replaceAll('"name":"arg1"', `"name":"${name}"`)));
    await writeFile(saved, await writeProject('named', binary, named, metadata, extras));
    const { prototype } = await call('describe_location', { ...await call('context_import', { path: saved }), address: '0x400280', kind: 'function' });
    assert.deepEqual(prototype.parameters.map(row => row.name), [name]);
  }
});

test('types in a project can have names of any length and parts that double', { skip }, async t => {
  const { root, call } = await workspace(t, true);
  const saved = join(root, 'types.rzwebprj');
  const { context_id } = await call('context_create', { path: process.env.RZWEB_TEST_ELF });
  await call('context_export_bundle', { context_id, path: saved });
  const { binary, rzdb, metadata, extras } = await readProject(await readFile(saved));
  const struct = (name, members) => [`${name}=struct`, `struct.${name}=${members.map(([member]) => member)}`,
    ...members.map(([member, type]) => `struct.${name}.${member}=${type},0,0`), ''].join('\n');
  const long = 'a'.repeat(200_000) + ' b';
  const part = at => 'anonymous struct ' + at;
  const twice = (name, type) => struct(name, [['a', type], ['b', type]]);
  const types = struct('wide', [['m', 'int'], [long, 'int']]) + twice('deep', 'struct ' + part(0))
    + Array.from({ length: 18 }, (_, at) => twice(part(at), at < 17 ? 'struct ' + part(at + 1) : 'int')).join('');
  await writeFile(saved, await writeProject('types', binary, editSection(rzdb, '/core/analysis/types', text => text.trimEnd() + '\n' + types), metadata, extras));
  const opened = await call('context_import', { path: saved });
  const inspect = name => call('inspect_type', { ...opened, category: 'type', name });
  assert.deepEqual((await inspect('wide')).layout.map(row => [row.name, row.offset]), [['m', 0], [long, 4]]);
  const { size, declaration } = await inspect('deep');
  assert.equal(size, 4 * 2 ** 19);
  assert.match(declaration, /^struct deep \{\n\tstruct \{\n\t\tstruct \{/);
  const { types: changed } = await call('edit_type', { ...opened, change: { kind: 'import', source: 'struct fresh { int a; };' } });
  assert.deepEqual(changed, ['fresh']);
});

test('a function is cut, grown and built again from its code', { skip }, async t => {
  const { reopen, edit, comment, references, read } = await project(t, calls);
  for (const [address, name] of [['0x1043', 'leave'], ['0x1028', 'check'], ['0x1000', 'start']]) await edit(address, { kind: 'create', name });
  await comment('0x1015', 'never comes back');
  const { blocks } = await read('0x1000');
  assert.deepEqual(blocks, [{ address: '0x1000', size: 32, jump: '0x1022' }, { address: '0x1022', size: 2, jump: '0x1027', fail: '0x1024' },
    { address: '0x1024', size: 3 }, { address: '0x1027', size: 1 }]);
  assert.deepEqual(await references('0x101e'), ['0x1022']);

  const marked = await edit('0x1043', { kind: 'no-return', value: true });
  assert.equal(marked.function.record.noreturn, true);
  await reopen();
  assert.deepEqual((await read('0x1000')).blocks, [{ address: '0x1000', size: 26 }]);
  assert.deepEqual(await references('0x101e'), []);
  await edit('0x1043', { kind: 'no-return', value: false });
  assert.deepEqual((await read('0x1000')).blocks, blocks);

  const { delta } = await edit('0x1000', { kind: 'resize', end: '0x101a' });
  assert.deepEqual(delta, { beforeBlocks: 4, afterBlocks: 1, beforeBytes: 40, afterBytes: 26,
    beforeFunctions: 3, afterFunctions: 3, beforeReferences: 3, afterReferences: 2 });
  await edit('0x1000', { kind: 'resize', end: '0x1028' });
  assert.deepEqual((await read('0x1000')).blocks, blocks);
  await edit('0x1000', { kind: 'remove-block', address: '0x1022' });
  await edit('0x1000', { kind: 'add-block', address: '0x1022', size: 2 });
  assert.deepEqual((await read('0x1000')).blocks, blocks);
  assert.match((await edit('0x1000', { kind: 'add-block', address: '0x1022', size: 2 }, true)).detail, /overlap the block at 0x1022/);

  await edit('0x1000', { kind: 'remove-block', address: '0x1024' });
  const again = await edit('0x1000', { kind: 'reanalyze' });
  assert.deepEqual([again.changed, again.function.record.name, again.function.blocks], [true, 'start', blocks]);
  assert.equal((await edit('0x1000', { kind: 'reanalyze' })).changed, false);
});

test('an indirect jump follows the target from a hint', { skip }, async t => {
  const { reopen, edit, override, references, read } = await project(t, indirect);
  await edit('0x1000', { kind: 'create', name: 'start' });
  const { blocks } = await read('0x1000');
  const { overrides } = await override({ kind: 'target', target: { type: 'jump', address: '0x1014' } });
  assert.deepEqual(overrides.hint, { addr: 0x100f, type: 'jmp', jump: 0x1014 });
  await reopen();
  assert.deepEqual((await read('0x1000')).blocks, [{ address: '0x1000', size: 17, jump: '0x1014' }, { address: '0x1014', size: 8 }]);
  assert.deepEqual(await references('0x100f'), ['0x1014']);
  await override({ kind: 'target', target: null });
  assert.deepEqual((await read('0x1000')).blocks, blocks);
  assert.deepEqual(await references('0x100f'), []);
});

test('an instruction shows its number in another form, and hints and marks are listed', { skip }, async t => {
  const { reopen, override, list, types } = await project(t, calls);
  await types('enum mode { SLOW = 1, FAST = 2 }; struct frame { int kept; int size; };');
  assert.deepEqual([await list('ahlj'), await list('Cdlj')], [[], []]);
  const shown = async (address, change) => (await override(change, address)).overrides.instruction;
  assert.equal(await shown('0x1035', { kind: 'enum', name: 'mode' }), 'mov eax, mode.SLOW');
  assert.equal(await shown('0x102f', { kind: 'number-base', base: 'binary', number: 1 }), 'cmp dword [rbp-0x04], 101b');
  assert.equal((await override({ kind: 'mark-data', bytes: 8 }, '0x1000')).changed, true);
  await reopen();
  assert.deepEqual(await list('ahlj'), [['0x102f', { nword: 1, immbase: 2 }], ['0x1035', { enum: 'mode', nword: 0 }]]);
  assert.deepEqual(await list('Cdlj'), [['0x1000', { type: 'Cd', name: '8', size: 8 }]]);

  const refused = async (address, change) => (await override(change, address, true)).detail;
  assert.match(await refused('0x103c', { kind: 'enum', name: 'speed' }), /no enum named speed/);
  assert.match(await refused('0x1035', { kind: 'enum', name: 'mode', number: 1 }), /shows only 0x01/);
  assert.match(await refused('0x102f', { kind: 'member', name: 'frame.size' }), /frame\.size does not fit the offset -0x04/);
  assert.equal((await list('ahlj')).length, 2);
  assert.equal(await shown('0x1035', { kind: 'enum', name: null }), 'mov eax, 0x01');
  await override({ kind: 'number-base', base: null }, '0x102f');
  await override({ kind: 'clear-data' }, '0x1000');
  await reopen();
  assert.deepEqual([await list('ahlj'), await list('Cdlj')], [[], []]);
});

test('a corrected function stays corrected in a deep analysis, and a comparison names what changed', { skip }, async t => {
  const { call, edit, override, comment, read } = await project(t, calls);
  await call('analysis_start', { depth: 1 });
  await comment('0x1015', 'never comes back');
  const { id: baseline_id, currentRevisionId: baseline_revision } = await call('context_get');
  await edit('0x1000', { kind: 'resize', end: '0x101a' });
  await override({ kind: 'mark-data', bytes: 14 }, '0x101a');
  const deep = await call('analysis_start', { depth: 3 });
  assert.deepEqual([deep.phases, deep.functions, deep.references], [['aaa', 'aaaa'], 3, 2]);
  assert.deepEqual((await read('0x1000')).blocks, [{ address: '0x1000', size: 26 }]);
  assert.equal((await call('disasm', { address: '0x1015', count: 1 })).rows[0].comment, 'never comes back');

  const compare = args => call('compare_contexts', { baseline_id, baseline_revision, ...args });
  const { items, reports } = await compare();
  // rizin 0.10 finds a narrower argument type.
  const typed = (...rows) => later ? rows : [];
  assert.deepEqual(items.map(row => [row.table, row.status, (row.baseline ?? row.current).name]), [...typed(['functions', 'changed', 'fcn.00001028']),
    ['functions', 'changed', 'fcn.00001000'], ...typed(['variables', 'changed', 'fcn.00001028: arg1']), ['references', 'removed', 'CODE fcn.00001000+0x1e \u2192 fcn.00001000+0x22'], ['marks', 'added', 'Data']]);
  assert.deepEqual(reports.filter(row => Object.keys(row.differences).length).map(row => [row.table, row.differences]),
    [['functions', { changed: later ? 2 : 1 }], ...typed(['variables', { changed: 1 }]), ['references', { removed: 1 }], ['marks', { added: 1 }]]);
  assert.deepEqual((await compare({ table: 'marks' })).items.map(row => [row.current.address, row.current.data]), [['0x101a', { size: 14 }]]);
  const { blocks, blocksEqual } = await compare({ current_address: '0x1000', baseline_address: '0x1000' });
  assert.equal(blocksEqual, false);
  assert.deepEqual(blocks.items.map(row => [row.status, row.baseline.address, row.changes]),
    [['changed', '0x1000', ['jump', 'size']], ['removed', '0x1022', undefined], ['removed', '0x1024', undefined], ['removed', '0x1027', undefined]]);
});

test('a function lists the data that points at it', { skip: needs('RZWEB_FIXTURES') }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(process.env.RZWEB_FIXTURES, 'mac.o') });
  await call('analysis_start', { context_id, depth: 2 });
  const { nodes } = await call('call_graph', { context_id });
  const incoming = async (address, scope) => (await call('xrefs', { context_id, address, scope })).to.map(({ address, type }) => type + ' ' + address);
  const [main, direct] = (await Promise.all(nodes.map(async ({ address }) => [address, await incoming(address, 'instruction')])))
    .find(([, rows]) => rows.some(row => row.startsWith('UNKNOWN')));
  for (const scope of ['auto', 'function']) {
    const rows = await incoming(main, scope);
    assert.deepEqual(direct.filter(row => !rows.includes(row)), [], scope);
  }
});
