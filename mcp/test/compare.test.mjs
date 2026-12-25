import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { after, before, elf, expected } from '../../scripts/known-builds.mjs';
import { later, workspace } from './client.mjs';

const skip = !process.env.RZWEB_WASM_DIR || !process.env.RZWEB_FIXTURES;
const sample = name => join(process.env.RZWEB_FIXTURES ?? '', name);

async function comparing(t, raw = false) {
  const { root, call } = await workspace(t, true, raw);
  const open = async (path, { data, depth, target } = {}) => {
    if (data) await writeFile(path = join(root, path), data);
    const { context_id } = await call('context_create', { path, target });
    if (depth) await call('analysis_start', { context_id, depth });
    return context_id;
  };
  const compare = (baseline_id, context_id, more) => call('compare_contexts', { baseline_id, context_id, limit: 100, ...more });
  return { call, open, compare };
}

const plain = name => name?.replace(/^(?:dbg|sym)\./, '');
// one line for each row, with both names when they differ.
const lines = ({ items }, table) => items.filter(row => !table || row.table === table)
  .map(row => [row.status, ...new Set([row.baseline, row.current].flatMap(side => side ? [plain(side.name)] : []))].join(' ')).sort();

test('names every difference of two known builds and nothing else', { skip }, async t => {
  const { open, compare } = await comparing(t);
  for (const depth of [1, 2]) {
    const old = await open('before-' + depth, { data: before(), depth });
    const next = await open('after-' + depth, { data: after(), depth });
    const report = await compare(old, next);
    assert.deepEqual(report.warnings, []);
    for (const [table, rows] of Object.entries(expected)) assert.deepEqual(lines(report, table), [...rows].sort(), table + ' ' + depth);
    const row = report.items.find(item => plain(item.current?.name) === 'pick');
    assert.deepEqual([row.code, row.changes], ['instructions', undefined]);
    const { items, blocks } = await compare(old, next, { baseline_address: row.baseline.address, current_address: row.current.address });
    assert.deepEqual(items.map(({ status, baseline, current }) => [status, baseline.opcode, current.opcode]), [['changed', 'jz 0x40103e', 'jz 0x401042']]);
    assert.deepEqual(blocks.items.map(({ status, changes, baseline }) => [status, changes, baseline.address]), [['changed', ['jump'], '0x401030']]);
    // main calls a function that has another name now, which is no difference in main.
    const main = report.items.find(item => plain(item.current?.name) === 'main');
    const calls = await compare(old, next, { baseline_address: main.baseline.address, current_address: main.current.address });
    assert.deepEqual([...new Set(calls.items.map(({ status }) => status))], ['moved']);
    const same = await compare(next, next);
    assert.deepEqual([same.summary, same.warnings, same.items], ['No differences.', [], []]);
  }
});

test('a function that somebody renamed is no difference in the ones that call it', { skip }, async t => {
  const { call, open, compare } = await comparing(t);
  const [old, next] = [await open('old', { data: before(), depth: 1 }), await open('next', { data: before(), depth: 1 })];
  const { items } = await compare(old, next, { table: 'functions', include_unchanged: true });
  const at = name => items.find(row => plain(row.current?.name) === name).current.address;
  await call('rename_function', { context_id: next, address: at('pick'), name: 'chosen' });
  const main = { baseline_address: at('main'), current_address: at('main') };
  const { items: rows, blocksEqual, warnings } = await compare(old, next, main);
  assert.deepEqual([rows, blocksEqual, warnings], [[], true, []]);
});

test('more names for a variable are no difference in what leads to it, before and after the project is opened again', { skip }, async t => {
  const { call, open, compare } = await comparing(t, true);
  const [old, next] = [await open(sample('globals'), { depth: 2 }), await open(sample('globals'), { depth: 2 })];
  const { items } = await compare(old, next, { table: 'references', include_unchanged: true });
  const { address, data: { to } } = items.map(row => row.current).find(row => row.name.startsWith('DATA') && row.name.includes(' obj.'));
  const names = Array.from({ length: 12 }, (_, i) => 'a' + i + '_name');
  await call('command', { context_id: next, command: names.map(name => 'f+ ' + name + ' 4 @ ' + to).join(';') });
  const read = async () => {
    const report = await compare(old, next);
    assert.deepEqual(lines(report, 'references'), [], address);
    const { items: rows } = await compare(old, next, { baseline_address: at('main'), current_address: at('main') });
    assert.deepEqual(rows, []);
    return report.items;
  };
  const { items: functions } = await compare(old, next, { table: 'functions', include_unchanged: true });
  const at = name => functions.find(row => plain(row.current?.name) === name).current.address;
  const before = await read();
  assert.equal(before.length, names.length);
  await call('context_close', { context_id: next });
  assert.deepEqual(await read(), before);
});

test('finds the same code in a raw image that was mapped somewhere else', { skip }, async t => {
  const { call, open, compare } = await comparing(t, true);
  const words = (size, ...list) => Buffer.concat(list.map(word => {
    const bytes = Buffer.alloc(size);
    bytes.writeUIntLE(word, 0, size);
    return bytes;
  }).concat(Buffer.alloc(0x40)));
  const images = [
    // lea rdi, [rip + 0x20]; mov eax, [rip + 0x30]; call +0x40; ret
    ['x86', 64, Buffer.from('488d3d200000008b0530000000e840000000c3'.padEnd(256, '90'), 'hex')],
    // adrp x0; add x0, x0, 0x40; adr x1; ldr x2, literal; bl; ret
    ['arm', 64, words(4, 0x90000000, 0x91010000, 0x100001e1, 0x58000182, 0x94000008, 0xd65f03c0)],
    // ldr r3, [pc, 16]; add r3, pc, r3; add r0, pc, 16; bl; bx lr
    ['arm', 32, words(4, 0xe59f3010, 0xe08f3003, 0xe28f0010, 0xeb000002, 0xe12fff1e, 0, 0, 0x1234)],
    // ldr r3, [pc, 12]; add r3, pc; adr r0; bx lr
    ['arm', 16, words(2, 0x4b03, 0x447b, 0xa003, 0x4770, 0, 0, 0, 0, 0x1234)],
  ];
  for (const [arch, bits, data] of images) {
    const [old, next] = await Promise.all(['0x1000', '0x42000'].map(async base => {
      const id = await open(arch + bits + base, { data, target: { arch, bits, bigEndian: false, base } });
      await call('edit_function_analysis', { context_id: id, address: base, change: { kind: 'create', name: 'start' } });
      return id;
    }));
    const report = await compare(old, next, { table: 'functions' });
    assert.ok(report.items.length && report.items.every(row => row.status === 'moved'), arch + bits + JSON.stringify(report.items));
    assert.deepEqual(report.warnings, ['The base addresses differ. The baseline starts at 0x1000 and this project starts at 0x42000. What only moved with its file is listed as moved.']);
    assert.deepEqual([report.baseline.format, report.baseline.base, report.current.base], ['raw image', '0x1000', '0x42000']);
    const code = await compare(old, next, { baseline_address: '0x1000', current_address: '0x42000', include_unchanged: true });
    assert.deepEqual([...new Set(code.items.map(row => row.status))], ['unchanged'], arch + bits + JSON.stringify(code.items));
    assert.equal(code.warnings.length, 1);
  }
});

test('never calls two files equal whose bytes differ where no table looks', { skip }, async t => {
  const { open, compare } = await comparing(t, true);
  const outside = 'The two files differ in bytes that belong to no section. No table lists these bytes.';
  const target = { arch: 'mips', bits: 32, bigEndian: true, base: '0x80001000' };
  const code = Buffer.from('24820001' + '03e00008' + '00000000' + '00000000', 'hex');
  const raw = await Promise.all(['one', 'other!'].map(text => open(text.length + '.bin', { data: Buffer.concat([code, Buffer.from(text)]), depth: 1, target })));
  // a byte that only the header of an elf file holds.
  const header = Buffer.from(await readFile(sample('tiny')));
  header[8] ^= 1;
  const [tiny, changed] = [await open(sample('tiny'), { depth: 1 }), await open('header', { data: header, depth: 1 })];
  const reports = [await compare(...raw), await compare(tiny, changed), await compare(tiny, tiny)];
  assert.deepEqual(reports.map(({ summary, warnings }) => [summary, warnings]), [['No differences.', [outside]], ['No differences.', [outside]], ['No differences.', []]]);
});

test('warns before it compares other processors or another depth', { skip }, async t => {
  const { open, compare } = await comparing(t);
  const [tiny, arm, deeper] = [await open(sample('tiny'), { depth: 1 }), await open(sample('arm.o'), { depth: 1 }), await open(sample('tiny'), { depth: 2 })];
  const report = await compare(tiny, arm);
  assert.match(report.warnings[0], /^The processors differ\. The baseline is for x86, 64-bit, little endian and this project is for arm, 32-bit, little endian\./);
  assert.match(report.warnings[1], /^The file formats differ\. The baseline is ELF64 and this project is ELF32\./);
  const placed = ({ items }) => items.filter(row => ['section offset', 'address', 'position', 'order'].includes(row.matchedBy)).map(row => [row.table, row.baseline.name, row.current.name]);
  // main calls inc on each processor. rizin 0.9 reads the target of the arm call wrong.
  const calls = [['references', 'CALL main+0x9 \u2192 sym.inc', 'CALL sym.main+0x8 \u2192 sym.inc']];
  assert.deepEqual(placed(report), later ? calls : []);
  assert.deepEqual(placed(await compare(tiny, await open(sample('a64.o'), { depth: 1 }))), calls);
  assert.deepEqual(report.items.filter(row => row.matchedBy === 'name' && row.table === 'functions').map(row => plain(row.current.name)).sort(), ['inc', 'main']);
  const { warnings, summary } = await compare(tiny, deeper);
  assert.deepEqual(warnings, ['The analysis depths differ. The baseline has Basic (aa) and this project has Full (aaa). What only the deeper one finds is listed as a difference.']);
  assert.notEqual(summary, 'No differences.');
});

test('a project that was edited after its analysis still has one', { skip }, async t => {
  const { call, open, compare } = await comparing(t, true);
  const [old, next] = [await open('old', { data: before(), depth: 2 }), await open('next', { data: before(), depth: 2 })];
  const { address } = (await compare(old, next, { table: 'functions', include_unchanged: true })).items.find(row => plain(row.current?.name) === 'pick').current;
  await call('command', { context_id: next, command: 'wx 90 @ ' + address });
  const { warnings, items } = await compare(old, next);
  assert.deepEqual(warnings, ['This project was edited, moved to another base address or opened with another engine build after its analysis, Full (aaa). '
    + 'What that analysis found is compared. Analyze it again to compare its present state.']);
  assert.ok(items.some(row => plain(row.current?.name) === 'pick' && row.status === 'changed'));
  assert.match((await compare(next, old)).warnings.join(), /^The baseline was edited, .* Full \(aaa\)\. What that analysis found is compared\.$/);

  // the command leaves no record of its own.
  const typed = await open('typed', { data: before() });
  await call('command', { context_id: typed, command: 'aa' });
  await call('command', { context_id: typed, command: 'wx 90 @ ' + address });
  assert.match((await compare(old, typed)).warnings.join(), /^This project has functions, but no complete analysis of its present bytes\./);
});

test('leaves functions that share a name to the reader', { skip }, async t => {
  const { open, compare } = await comparing(t);
  const build = (...values) => elf([['_start', 'b83c000000 0f05'], ...values.map(value => ['helper', 'b80' + value + '000000 c3'])]);
  const old = await open('old', { data: build(1, 2, 3), depth: 1 });
  const next = await open('next', { data: build(4, 5, 6), depth: 1 });
  const { items } = await compare(old, next, { table: 'functions' });
  // rizin cuts the last instruction off the first one, which tells it apart.
  const others = { count: 3, candidates: ['0x401020', '0x401030'] };
  assert.deepEqual(items.map(row => [row.status, (row.baseline ?? row.current).address, row.shared]), [['changed', '0x401010', undefined],
    ['removed', '0x401020', others], ['removed', '0x401030', others], ['added', '0x401020', others], ['added', '0x401030', others]]);
  const chosen = await compare(old, next, { baseline_address: '0x401020', current_address: '0x401030' });
  assert.deepEqual(chosen.items.map(row => [row.status, row.baseline.opcode, row.current.opcode]), [['changed', 'mov eax, 0x02', 'mov eax, 0x06']]);
});

test('lists a renamed variable and a changed structure as two rows', { skip }, async t => {
  const { call, open, compare } = await comparing(t);
  const context_id = await open(sample('debug-pie'), { depth: 2 });
  await call('edit_type', { context_id, change: { kind: 'import', source: 'struct ops { int refs; int flags; };' } });
  const { currentRevisionId: baseline_revision } = await call('context_get', { context_id });
  assert.deepEqual((await compare(context_id, context_id, { baseline_revision })).items, []);
  const { address } = (await call('list_functions', { context_id, query: 'dbg.main' })).items[0];
  await call('edit_function_analysis', { context_id, address, change: { kind: 'rename-variable', name: 't', next: 'total' } });
  await call('edit_type', { context_id, change: { kind: 'replace', name: 'ops', source: 'struct ops { int refs; long flags; };' } });
  const report = await compare(context_id, context_id, { baseline_revision });
  assert.deepEqual(report.items.map(row => [row.table, row.status, row.baseline.name, row.current.name, row.changes]), [
    ['variables', 'changed', 'dbg.main: t', 'dbg.main: total', ['name']], ['types', 'changed', 'ops', 'ops', ['definition']]]);
  assert.deepEqual(report.warnings, []);
});
