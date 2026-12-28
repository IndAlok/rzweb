// code, graphs and references as rows, compared with the native release.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { parseNativeJson } from '../dist/nativeJson.js';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const { RZWEB_FIXTURES: fixtures, RZWEB_NATIVE } = process.env;
const skip = needs('RZWEB_WASM_DIR', 'RZWEB_FIXTURES', 'RZWEB_NATIVE');
const hex = value => '0x' + BigInt(value).toString(16);

function native(file, ...commands) {
  const args = ['-N', '-qq', '-e', 'scr.color=0', ...commands.flatMap(command => ['-c', command]), resolve(fixtures, file)];
  return parseNativeJson(execFileSync(RZWEB_NATIVE, args, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }));
}

test('code is read by page before any analysis', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'debug-pie') });
  const [{ record: text }] = (await call('list_records', { context_id, table: 'iSj', query: '.text' })).items;
  const read = (address, count) => call('disasm', { context_id, address, count });
  const pages = [await read(hex(text.vaddr), 20)];
  while (pages.length < 4) pages.push(await read(pages.at(-1).next, 20));
  const rows = pages.flatMap(page => page.rows);
  assert.deepEqual(rows.map(row => [row.address, row.bytes, row.text]),
    native('debug-pie', 'pdj 80 @! 4096 @ ' + text.vaddr).map(row => [hex(row.offset), row.bytes, row.disasm]));
  assert.deepEqual((await read(hex(text.vaddr), 80)).rows, rows);
  assert.deepEqual(pages.slice(1).map(page => page.previous), pages.slice(0, -1).map(page => page.rows[0].address));
  assert.ok(rows.some(row => row.jump && row.fail) && rows.some(row => row.call && !row.fail));
  assert.ok(rows[0].flags.includes('entry0'));

  const maps = native('debug-pie', 'omlj').sort((a, b) => a.from - b.from);
  const end = await read(hex(maps[1].to - 1), 4);
  assert.deepEqual([end.rows.length <= 1, end.next], [true, hex(maps[2].from)]);
  assert.equal((await read(hex(maps[0].from), 4)).previous, null);
  await call('disasm', { context_id, address: '0xdead0000', count: 4 }, true);
});

test('data that the loader changes has the place in the file that its row names', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'debug-pie') });
  const records = async table => (await call('list_records', { context_id, table, limit: 250 })).items;
  const data = await readFile(join(fixtures, 'debug-pie'));
  const [start, last] = (await records('omlj')).filter(({ record }) => record.name.startsWith('vmap.LOAD'));
  assert.deepEqual([last, start.file_offset], [undefined, start.record.delta]);
  for (const name of ['.init_array', '.data']) {
    const { record, address, file_offset } = (await records('iSj')).find(row => row.record.name === name);
    const read = await call('read_bytes', { context_id, space: 'mapped', address, length: record.size });
    assert.deepEqual([read.file_offset, read.stored], [hex(file_offset), true], name);
    if (name === '.data') assert.equal(read.hex.slice(0, 16), data.subarray(file_offset, file_offset + 8).toString('hex'));
    const { matches } = await call('search_file', { context_id, space: 'mapped', kind: 'hex', query: read.hex.slice(0, 32), start: address });
    assert.equal(matches[0].file_offset, file_offset);
  }
});

test('the relocations of a windows program lead to their bytes', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'pe32.exe') });
  const { items, source } = await call('list_records', { context_id, table: 'irj' });
  assert.match(source, /adds the image base to vaddr/);
  assert.deepEqual(items.map(({ record: { address: _, ...record } }) => record), native('pe32.exe', 'irj'));
  assert.deepEqual(items.map(row => row.address), items.map(({ record }) => hex(0x400000 + record.vaddr)));
  for (const { address, file_offset } of items) {
    assert.equal((await call('read_bytes', { context_id, space: 'mapped', address, length: 4 })).file_offset, hex(file_offset));
  }
});

test('a file that was cut inside its code lists its bytes and what rizin prints behind them', { skip }, async t => {
  const { call, root } = await workspace(t, true);
  const plain = '@e:asm.tabs=0,' + ['offset', 'bytes', 'lines', 'xrefs', 'flags', 'comments', 'functions'].map(name => `asm.${name}=false`).join();
  // the file ends behind a call, between two instructions and inside one.
  for (const length of [4161, 4352, 4342]) {
    const path = join(root, `cut-${length}`);
    await writeFile(path, (await readFile(join(fixtures, 'tiny'))).subarray(0, length));
    const { context_id } = await call('context_create', { path });
    const listed = native(path, `pdJ 90 @! 304 @ 0x401020 ${plain}`).map(({ offset, text }) => [hex(offset), text.trim()]);
    const { rows, next } = await call('disasm', { context_id, address: '0x401020', count: 80 });
    assert.deepEqual(rows.map(({ address, text }) => [address, text]), listed.slice(0, 80));
    assert.equal(next, listed[80][0]);
    assert.ok(rows.every(({ address, bytes }, i) => BigInt(address) + BigInt(bytes.length / 2) === BigInt(rows[i + 1]?.address ?? next)));
    const end = 0x400000 + length;
    const cut = await call('read_bytes', { context_id, space: 'mapped', address: hex(end - 16), length: 64 });
    assert.deepEqual([cut.length, cut.stored, cut.next], [16, true, hex(end)]);
    const behind = await call('read_bytes', { context_id, space: 'mapped', address: hex(end), length: 2 });
    assert.deepEqual([behind.hex, behind.file_offset, behind.stored], ['ffff', null, false]);
    await call('analysis_start', { context_id, depth: 1 });
    const { from } = await call('xrefs', { context_id, address: '0x40103b' });
    assert.match(from[0].opcode, /^call /);
  }
});

test('texts with signs of several scripts are whole in the table and in what a function refers to', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'texts.elf') });
  await call('analysis_start', { context_id, depth: 1 });
  const texts = ['größe — 名前', 'naïve café 12 €', 'emoji 🚲 bike', 'Привет мир', 'größe — 名前', '日本語テキスト', 'Änderungen', 'größe — 名前', 'price: 5 €'];
  const { items } = await call('list_records', { context_id, table: 'izj' });
  assert.deepEqual(items.map(({ record }) => record.string), texts);
  const { strings } = await call('function_briefing', { context_id, address: '0x400200' });
  assert.deepEqual(strings.map(row => row.string), texts);
});

test('what another segment covers has no address and leads to its place in the file', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'overlay.elf') });
  const under = { address: null, covered: '0x500040', file_offset: 0x340 };
  const part = ({ address, covered, file_offset }) => ({ address, ...(covered && { covered }), file_offset });
  const named = (rows, name, key = 'name') => rows.find(row => (row.record ?? row)[key] === name);
  const { items: strings } = await call('list_strings', { context_id, contains: 'greeting' });
  assert.deepEqual([part(named(strings, 'covered greeting', 'string')), part(named(strings, 'greeting on top', 'string'))], [under, { address: '0x500040', file_offset: 0x440 }]);
  for (const [table, below, above] of [['izj', 'covered greeting', 'greeting on top'], ['isj', 'first_text', 'second_text'], ['iSj', '.rodata.first', '.rodata.second']]) {
    const { items } = await call('list_records', { context_id, table });
    const key = table === 'izj' ? 'string' : 'name';
    assert.deepEqual([part(named(items, below, key)), part(named(items, above, key))], [under, { address: '0x500040', file_offset: 0x440 }], table);
  }
  for (const [domain, query] of [['strings', 'covered greeting'], ['symbols', 'first_text']]) {
    const { hits: [hit] } = await call('search_records', { context_id, domain, query });
    assert.deepEqual([hit.address, hit.covered, hit.offset], [null, '0x500040', 0x340], domain);
  }
});

test('a string is one row, and so is a range that the project marks as data', { skip }, async t => {
  const { call } = await workspace(t, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'tables') });
  await call('analysis_start', { context_id, depth: 1 });
  const strings = await call('disasm', { context_id, address: '0x402012', count: 4 });
  assert.deepEqual(strings.rows.map(row => [row.address, row.text, row.bytes, row.data, row.flags[0]]), [
    ['0x402012', '.string "north" ; len=6', '6e6f72746800', true, 'str.north'],
    ['0x402018', '.string "south" ; len=6', '736f75746800', true, 'str.south'],
    ['0x40201e', '.string "east" ; len=5', '6561737400', true, 'str.east'],
    ['0x402023', '.string "west" ; len=5', '7765737400', true, 'str.west']]);
  assert.equal(strings.next, '0x402028');

  const before = await call('disasm', { context_id, address: '0x401106', count: 3 });
  assert.deepEqual(before.rows.map(row => row.data), [undefined, undefined, undefined]);
  await call('edit_decode_overrides', { context_id, address: '0x401107', change: { kind: 'mark-data', bytes: 8 } });
  const { rows } = await call('disasm', { context_id, address: '0x401106', count: 3 });
  const [listed] = native('tables', 'aa;Cd 8 @ 0x401107;pdJ 1 @ 0x401107 @e:asm.lines=false,asm.functions=false');
  assert.deepEqual(rows[1].address.replace('0x', '0x00') + '      ' + rows[1].text, listed.text.trim());
  assert.equal(rows[1].data, true);
  assert.deepEqual([rows[0], rows[2].address], [before.rows[0], '0x40110f']);
});

test('an architecture without pseudo syntax gets the instructions of the native release', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'rv.o') });
  await call('analysis_start', { context_id, depth: 1 });
  const [first] = (await call('list_functions', { context_id })).items;
  const listing = await call('decompile', { context_id, address: first.address, selected: 'pseudo' });
  const rows = native('rv.o', 'aa;pdfj @ ' + first.address).ops;
  assert.deepEqual(listing.addresses.filter(Boolean), rows.map(row => hex(row.offset)));
  const lines = listing.code.split('\n').filter((_, i) => listing.addresses[i]);
  assert.deepEqual(lines.map(line => line.split(';')[0].trim()), rows.map(row => row.disasm));
  assert.deepEqual([listing.pseudo, listing.notice.endsWith('Showing plain disassembly.')], [false, true]);
  const chosen = await call('decompile', { context_id, address: first.address });
  if (chosen.engine === 'pseudo') assert.ok(chosen.notice.endsWith('Showing plain disassembly.'));
  else assert.ok(chosen.addresses.filter(Boolean).every(at => listing.addresses.includes(at)));
  assert.equal((await call('decompile', { context_id, address: '0x10' }, true)).code, 'not-found');
});

test('the type of a variable leads to its record', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'dwarf4') });
  await call('analysis_start', { context_id, depth: 1 });
  const [{ address }] = (await call('list_functions', { context_id, query: 'area' })).items;
  const { variables: [point] } = await call('describe_location', { context_id, address, kind: 'function' });
  const read = (name, failed) => call('inspect_type', { context_id, category: 'type', name }, failed);
  const type = await read(point.type);
  assert.deepEqual([point.type, type.name, type.layout.map(member => member.name)], ['Point *', 'Point', ['x', 'y', 'shape']]);
  assert.deepEqual(type.record, native('dwarf4', 'aa;tj "Point"'));
  for (const name of ['const struct Point *', 'Point * const ', 'Point [4]', 'Point *[3]', 'Point (*)[3][4]']) assert.deepEqual(await read(name), type);
  assert.deepEqual((await read('char *')).record, native('dwarf4', 'aa;tj "char *"'));
  for (const name of ['struct nope *', 'Point (*)(int)', '']) assert.equal((await read(name, true)).code, 'not-found');
});

test('a type can have a name that c cannot spell, and rizin never runs it', { skip }, async t => {
  const { root, engine, call } = await workspace(t, true);
  const path = join(root, 'names');
  const data = await readFile(join(fixtures, 'dwarf4'));
  for (const [name, next] of [['Point', 'P<1u>'], ['shape', '`s 1`']]) data.write(next, data.indexOf('\0' + name + '\0') + 1);
  await writeFile(path, data);
  const { context_id } = await call('context_create', { path });
  await call('analysis_start', { context_id, depth: 1 });
  const [{ address }] = (await call('list_functions', { context_id, query: 'area' })).items;
  const { variables: [point] } = await call('describe_location', { context_id, address, kind: 'function' });
  const read = name => call('inspect_type', { context_id, category: 'type', name });
  const seek = engine.cmd('s');
  const type = await read(point.type);
  assert.deepEqual([point.type, type.name, type.layout.map(member => [member.name, member.size])],
    ['P<1u> *', 'P<1u>', [['x', 4], ['y', 4], ['`s 1`', 4]]]);
  assert.deepEqual(type.record, native(path, "aa;tj 'P<1u>'"));
  assert.deepEqual((await read('`s 1`')).members, native(path, "aa;tej '`s 1`'"));
  assert.equal(engine.cmd('s'), seek);
  await call('edit_type', { context_id, change: { kind: 'rename', name: type.name, next: 'Pair', confirm: true } });
  assert.deepEqual((await read('Pair')).layout, type.layout);
  const long = 'nested_'.repeat(40);
  await call('edit_type', { context_id, change: { kind: 'import', source: `struct ${long} { int x; };` } });
  assert.equal((await read(`struct ${long} *`)).size, 4);
  await call('edit_type', { context_id, change: { kind: 'remove', name: long } });
});

test('references carry the name and address of their other end', { skip }, async t => {
  const { call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'debug-pie') });
  await call('analysis_start', { context_id, depth: 1 });
  const functions = (await call('list_functions', { context_id })).items;
  const sum = functions.find(row => row.name === 'sym.sum').address;
  const { to } = await call('xrefs', { context_id, address: sum });
  assert.deepEqual(to.map(row => [row.address, row.type]), native('debug-pie', 'aa', 'axtj @ ' + sum).map(row => [hex(row.from), row.type]));
  assert.deepEqual(to.map(row => row.name), ['sym.sum', 'main']);
  assert.deepEqual(to.map(row => row.opcode), to.map(row => native('debug-pie', 'aa', 'pdj 1 @ ' + hex(row.from))[0].opcode));
  const main = functions.find(row => row.name === 'main').address;
  const { xrefs } = await call('function_briefing', { context_id, address: main });
  assert.ok(xrefs.from.some(row => row.name === 'sym.sum' && row.address === sum));
  const { rows } = await call('disasm', { context_id, address: main, count: 40 });
  const listed = native('debug-pie', 'aa', 'pdfj @ main');
  assert.deepEqual(rows.slice(0, listed.ops.length).map(row => row.references.map(ref => ref.address)),
    listed.ops.map(op => (op.xrefs_from ?? []).map(ref => hex(ref.addr))));
  assert.equal(rows[0].function, main);
});

test('graphs match the blocks and calls of the native release', { skip }, async t => {
  const { call, root } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'debug-pie') });
  await call('analysis_start', { context_id, depth: 1 });
  const main = (await call('list_functions', { context_id, query: 'main' })).items.find(row => row.name === 'main').address;
  const graph = await call('function_graph', { context_id, address: main });
  const blocks = native('debug-pie', 'aa', 'afbj @ main');
  assert.deepEqual(graph.blocks, blocks.map(row => ({ address: hex(row.addr), size: row.size })));
  assert.deepEqual(graph.edges, blocks.flatMap(row => ['jump', 'fail'].filter(kind => row[kind] !== undefined)
    .map(kind => ({ from: hex(row.addr), to: hex(row[kind]), kind }))));
  assert.deepEqual([graph.truncated, graph.totals.nodes], [false, blocks.length]);
  const part = await call('function_graph', { context_id, address: main, max_nodes: 2 });
  assert.deepEqual([part.blocks.length, part.truncated, part.totals], [2, true, graph.totals]);
  const last = hex(Math.max(...blocks.map(row => row.addr)));
  const near_last = await call('function_graph', { context_id, address: last, max_nodes: 2 });
  assert.ok(near_last.blocks.some(row => row.address === last) && near_last.edges.length);

  const [leaves] = native('debug-pie', 'aa', 'afbj @ entry.init0');
  const from = hex(leaves.addr), to = hex(leaves.jump);
  const { blocks: shown, edges, totals } = await call('function_graph', { context_id, address: from });
  assert.deepEqual([shown, edges, totals], [
    [{ address: from, size: leaves.size }, { address: to, external: true }], [{ from, to, kind: 'jump' }], { nodes: 2, edges: 1 }]);

  const functions = native('debug-pie', 'aa', 'aflj');
  const starts = new Set(functions.map(fn => fn.offset));
  const links = functions.flatMap(fn => (fn.callrefs ?? []).filter(({ type, to }) => type === 'CALL' || (type === 'CODE' && to !== fn.offset && starts.has(to)))
    .map(ref => [...[fn.offset, ref.to, ref.from].map(hex), ref.type === 'CALL' ? 'call' : 'jump'].join()));
  const calls = links.map(link => link.split(',').slice(0, 3).join());
  const all = await call('call_graph', { context_id });
  assert.deepEqual(all.edges.map(edge => [edge.from, edge.to, edge.site, edge.kind].join()).sort(), links.sort());
  const known = new Set(functions.map(fn => hex(fn.offset)));
  assert.deepEqual(all.nodes.filter(node => known.has(node.address)).length, known.size);
  assert.ok(all.nodes.every(node => known.has(node.address) || all.edges.some(edge => edge.to === node.address)));
  const titles = new Map(native('debug-pie', 'aa', 'agC json').nodes.map(node => [hex(node.offset), node.title]));
  assert.deepEqual(all.nodes.map(node => node.name), all.nodes.map(node => titles.get(node.address)));
  assert.ok(all.nodes.some(node => !known.has(node.address) && node.name.startsWith('reloc.')));
  assert.equal(all.totals.functions ?? all.totals.nodes, known.size);
  for (const { address, name, kind } of all.nodes) assert.equal(kind, known.has(address) ? undefined : /^(reloc|sym\.imp)\./.test(name) ? 'import' : kind === 'data' ? 'data' : 'code');
  const near = await call('call_graph', { context_id, address: main });
  assert.equal(near.nodes[0].address, main);
  assert.ok(near.nodes.length < all.nodes.length && near.nodes.some(node => node.name === 'sym.sum'));
  const sides = {};
  for (const direction of ['callers', 'callees']) {
    sides[direction] = (await call('call_graph', { context_id, address: main, direction })).nodes.slice(1).map(node => node.address);
  }
  const ends = (side, other) => [...new Set(calls.map(call => call.split(',')).filter(call => call[side] === main).map(call => call[other]))];
  assert.deepEqual([sides.callers.sort(), sides.callees.sort()], [ends(1, 0).sort(), ends(0, 1).sort()]);
  assert.equal((await call('call_graph', { context_id, address: '0x0' }, true)).code, 'not-found');

  // in a reopened project the section's flag is the newest one.
  const path = join(root, 'again.rzwebprj');
  await call('context_export_bundle', { context_id, path });
  const again = await call('context_import', { path });
  assert.deepEqual((await call('call_graph', { context_id: again.context_id })).nodes, all.nodes);
});

test('the call graph shows a call at the end of a function as a jump', { skip }, async t => {
  const { call } = await workspace(t);
  const path = join(import.meta.dirname, 'debug', 'jumps.so');
  const { context_id } = await call('context_create', { path });
  await call('analysis_start', { context_id, depth: 2 });
  const { items } = await call('list_functions', { context_id });
  const at = name => items.find(item => item.name === name).address;
  const read = async (address, direction) => {
    const { nodes, edges } = await call('call_graph', { context_id, address, direction });
    const names = new Map(nodes.map(({ address, name }) => [address, name]));
    return edges.map(({ from, to, kind }) => [names.get(from), kind, names.get(to)].join(' ')).sort();
  };
  assert.deepEqual(await read(at('sym.pick'), 'callees'), ['sym.pick call sym.say', 'sym.pick jump sym.say', 'sym.pick jump sym.twice', 'sym.pick jump sym.twice']);
  assert.deepEqual(await read(at('sym.twice'), 'callers'), ['sym.loop call sym.twice', 'sym.pick jump sym.twice', 'sym.pick jump sym.twice']);
  assert.deepEqual(await read(at('sym.say'), 'callees'), ['sym.say jump reloc.puts']);
});

test('the graphs name what rizin did not find the way to', { skip }, async t => {
  const { call } = await workspace(t);
  const open = async name => {
    const { context_id } = await call('context_create', { path: join(fixtures, name) });
    await call('analysis_start', { context_id, depth: 2 });
    return (tool, args) => call(tool, { context_id, ...args });
  };
  const classes = await open('classes');
  const blocks = native('classes', 'aaa', 'ablj').filter(block => block.fcns.length);
  const entries = new Set(native('classes', 'aaa', 'aflj').map(fn => fn.offset));
  const outside = native('classes', 'aaa', 'axlj').filter(({ from, to, type }) => (type === 'CALL' || (type === 'CODE' && entries.has(to))) && !blocks.some(({ addr, size }) => from >= addr && from < addr + size))
    .map(({ from, to, type }) => ({ from: hex(from), to: hex(to), ...type === 'CODE' && { kind: 'jump' } }));
  assert.ok(outside.length);
  assert.deepEqual((await classes('call_graph')).outside_calls, { total: outside.length, first: outside });
  const [{ from, to }] = outside;
  assert.deepEqual((await classes('call_graph', { address: to, direction: 'callers' })).outside_calls.first.map(row => row.from), [from]);
  assert.equal((await classes('call_graph', { address: to, direction: 'callees' })).outside_calls, undefined);

  const { address } = (await classes('list_functions', { query: 'sym.register_tm_clones' })).items[0];
  const jump = native('classes', 'aaa', 'pdfj @ sym.register_tm_clones').ops.find(op => op.type === 'rjmp');
  assert.deepEqual((await classes('function_graph', { address })).unresolved_jumps, [hex(jump.offset)]);
  assert.equal((await classes('function_graph', { address: (await classes('list_functions', { query: 'main' })).items[0].address })).unresolved_jumps, undefined);
  const { items } = await classes('list_functions', { query: 'sym.imp.' });
  assert.ok(items.length);
  for (const item of items) assert.equal((await classes('function_graph', { address: item.address })).unresolved_jumps, undefined, item.name);
});

test('a jump through a register is unresolved on loongarch, and a return of riscv is not', { skip }, async t => {
  const { root, call } = await workspace(t, true, true);
  const graphOf = async (arch, code) => {
    const path = join(root, arch + '.bin');
    await writeFile(path, Buffer.from(code, 'hex'));
    const { context_id } = await call('context_create', { path, target: { arch, bits: 64, bigEndian: false, base: '0x0' } });
    await call('command', { context_id, command: 'af @ 0' });
    return call('function_graph', { context_id, address: '0x0' });
  };
  // jr a1 ends no block for rizin.
  const table = await graphOf('loongarch', '051c8003a47c0068840c410005feff1ba560c50285140c38042c8003a000004c04a8bf022000004c' + '04a08f032000004c'.repeat(12));
  assert.deepEqual([table.totals.nodes > 1, table.unresolved_jumps], [true, ['0x1c']]);
  const plain = await graphOf('riscv', '01458280');
  assert.deepEqual([plain.totals.nodes, plain.unresolved_jumps], [1, undefined]);
});

test('a chosen flag space hides no name from the call graph and from data', { skip }, async t => {
  const { call } = await workspace(t, true, true);
  const { context_id } = await call('context_create', { path: join(fixtures, 'debug-pie') });
  await call('analysis_start', { context_id, depth: 1 });
  const [{ vaddr }] = native('debug-pie', 'izj');
  const read = async () => [(await call('call_graph', { context_id })).nodes,
    (await call('disasm', { context_id, address: hex(vaddr), count: 1 })).rows[0].flags];
  const before = await read();
  await call('command', { context_id, command: 'fs symbols' });
  const [nodes, flags] = await read();
  assert.deepEqual([nodes, flags], before);
  const titles = native('debug-pie', 'aa;fs symbols', 'agC json').nodes.map(node => node.title);
  assert.ok(nodes.some(node => node.name.startsWith('reloc.')) && nodes.every(node => titles.includes(node.name)));
  const [line] = native('debug-pie', `fs symbols;pdJ 1 @ ${vaddr} @e:asm.lines=false`);
  assert.ok(flags.length && flags.every(flag => line.text.includes(`;-- ${flag}:`)), line.text);
  const chosen = parseNativeJson((await call('command', { context_id, command: 'fslj' })).output).find(space => space.selected);
  assert.equal(chosen.name, 'symbols');
});

test('an analysis reports each stage and keeps the finished ones when its request is cancelled', { skip }, async t => {
  const { client, call } = await workspace(t);
  const { context_id } = await call('context_create', { path: join(fixtures, 'debug-pie') });
  const start = (depth, options) => client.callTool({ name: 'analysis_start', arguments: { context_id, depth } }, undefined, options);
  const cancel = new AbortController();
  const seen = [];
  await assert.rejects(start(3, {
    signal: cancel.signal,
    onprogress: ({ message, progress, total }) => {
      seen.push([progress, total, message]);
      if (progress === 1) cancel.abort();
    },
  }));
  assert.deepEqual(seen, [[0, 3, 'Running aa.'], [1, 3, 'Running aaa.']]);
  assert.ok((await call('list_functions', { context_id })).total);
  const status = await call('analysis_status', { context_id });
  assert.deepEqual([status.job, status.depth, status.requested_depth], ['idle', 1, 3]);
  const rest = await call('analysis_start', { context_id, depth: 3 });
  assert.deepEqual([rest.phases, rest.depth, rest.cancelled], [['aaa', 'aaaa'], 3, false]);
});
