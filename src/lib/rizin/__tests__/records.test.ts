import { expect, it } from 'vitest';
import {
  coveredIn, describe, linkImports, membersOf, offsetsIn, parseRecords, placeRelocations, readTable, selectRecords, sourceWindow, tables, tableSources, versionSummary, withoutCovered, type Table,
} from '../records';
import { searchRecords } from '../../../../mcp/src/workspaceSearch';
import { targets, validateTarget } from '../../../../mcp/src/target';
import { readProject, writeProject } from '../projectBundle';

it('distinguishes absent source records from invalid or incomplete reports', () => {
  expect(parseRecords('ixj', 'No source info available.\n')).toEqual([]);
  const report = { output: '', status: 'error', error: 'Command failed', outputBytes: 0, truncated: false, invalidUtf8: false } as const;
  expect(readTable('iMj', report)).toEqual([]);
  expect(() => readTable('iej', report)).toThrow('Command failed');
  const raw = { arch: 'arm', bits: 32, bigEndian: false, base: 16384 };
  expect(readTable('isj', report, raw)).toEqual([]);
  for (const table of ['izzj', 'flj'] as const) expect(() => readTable(table, report, raw)).toThrow('Command failed');
  expect(parseRecords('iIj', '{"arch":"arm"}')).toEqual([{ arch: 'arm' }]);
  expect(() => parseRecords('ixj', '[{}')).toThrow();
  expect(() => parseRecords('isj', '{}')).toThrow();
});

it('keeps physical offsets, virtual addresses and wide fields distinct', () => {
  const [symbol] = parseRecords('isj', '[{"vaddr":18446744073709551614,"paddr":0}]');
  expect(describe(symbol, 'isj')).toMatchObject({
    address: '18446744073709551614',
    exact: '0xfffffffffffffffe',
    physical: 0,
    value: { vaddr: '18446744073709551614' },
  });
  expect(describe({ from: 0, to: 64 }, 'axlj')).toMatchObject({ address: 0, target: 64, physical: null });
  expect(describe({ file: 'main.c', line: 3, addr: 20 }, 'ixj')).toMatchObject({
    name: 'main.c:3',
    address: 20,
  });
  expect(sourceWindow(['one', 'two', 'three'], 3, 1)).toEqual([
    { number: 2, content: 'two' },
    { number: 3, content: 'three' },
  ]);
  expect(sourceWindow(['one'], 0)).toEqual([]);
});

it('names hints and marks by what they do and hides cleared hints', () => {
  const hints = parseRecords('ahlj', JSON.stringify([
    { addr: 16, jump: 64, type: 'jmp' }, { addr: 24, nword: 1 }, { addr: 32, size: 2, immbase: 3, nword: 1 }, { addr: 40, offset: 'point.y' }, { addr: 48, bits: 0 },
  ])).map(row => describe(row, 'ahlj'));
  expect(hints).toMatchObject([
    { name: 'Jumps to 0x40', exact: '0x10', destination: '0x40' }, { name: 'Instruction size 2, number as port', exact: '0x20', destination: null },
    { name: 'Offset as point.y', exact: '0x28' }, { name: 'Usual bits from here', exact: '0x30' },
  ]);
  expect(selectRecords(hints, '0x40').map(row => row.exact)).toEqual(['0x10']);
  const marks = [{ offset: 64, type: 'Cd', name: '4', size: 4 }, { offset: 72, type: 'Cd', name: '', size: 8 }, { offset: 80, type: 'Cd', name: 'obj.table', size: 16 }];
  expect(parseRecords('Cdlj', JSON.stringify(marks)).map(row => describe(row, 'Cdlj'))).toMatchObject([
    { name: 'Data', detail: '4 bytes', exact: '0x40' }, { name: 'Data', detail: '8 bytes' }, { name: 'obj.table', detail: '16 bytes', exact: '0x50' },
  ]);
  const texts = [{ offset: 64, type: 'Cs', name: 'Z3LDvMOfZQ==', enc: 'utf8' }, { offset: 72, type: 'Cs', name: btoa('caf\xe9'), enc: '8bit' }];
  const listed = parseRecords('Cslj', JSON.stringify(texts)).map(row => describe(row, 'Cslj'));
  expect(listed).toMatchObject([{ name: 'grüße', detail: 'utf8', exact: '0x40' }, { name: 'café', detail: '8bit' }]);
  expect(selectRecords(listed, 'CAFÉ').map(row => row.exact)).toEqual(['0x48']);
  expect(describe({ offset: 80, type: 'Cf', name: 'x4d2 id count' }, 'Cflj')).toMatchObject({ name: 'x4d2 id count', exact: '0x50' });
});

it('gives no address to file names and segments that have no place', () => {
  const file = { name: 'crtstuff.c', type: 'FILE', size: 0, vaddr: 0, paddr: 0 };
  const code = { name: 'main', type: 'FUNC', size: 11, vaddr: 0, paddr: 232 };
  const stack = { name: 'GNU_STACK', size: 0, vsize: 0, vaddr: 0, paddr: 0 };
  const loaded = { name: 'LOAD0', size: 11, vsize: 11, vaddr: 0, paddr: 0 };
  const bss = { name: '.bss', size: 0, vsize: 8, vaddr: 4096, paddr: 0 };
  const none = { address: null, exact: null, physical: null };
  expect(describe(file, 'isj')).toMatchObject(none);
  expect(describe(stack, 'iSSj')).toMatchObject(none);
  expect(describe(code, 'isj')).toMatchObject({ address: 0, exact: '0x0', physical: 232 });
  expect(describe(loaded, 'iSSj')).toMatchObject({ address: 0, exact: '0x0', physical: 0 });
  expect(describe(bss, 'iSSj')).toMatchObject({ exact: '0x1000', physical: null });
  // a thread local's address is an offset in its tls block.
  const local = { name: 'errno', type: 'TLS', size: 4, vaddr: 4, paddr: 4 };
  expect(describe(local, 'isj')).toMatchObject(none);
  expect(describe(local, 'iEj')).toMatchObject(none);
  const symbols = [file, code].map(row => describe(row, 'isj'));
  expect(selectRecords(symbols, '0x0').map(row => row.name)).toEqual(['main']);
  const register = { name: 'PPU_STATUS', type: 'MMIO', size: 1, vaddr: 8194, paddr: 8194 };
  const maps = [{ from: 0, to: 64, fd: 3, delta: 232, perm: 'r-x', name: 'fmap.LOAD0' }];
  const search = (query: string) => searchRecords(command => JSON.stringify(command === 'omlj' ? maps : [file, code, register]),
    { domain: 'symbols', query }).hits;
  expect(search('crtstuff')).toMatchObject([{ address: null, offset: undefined }]);
  expect(search('0x0')).toMatchObject([{ label: 'main', address: '0x0', offset: 232 }]);
  expect(search('ppu')).toMatchObject([{ address: '0x2002', offset: undefined }]);
});

it('keeps a file offset only where the maps show the same bytes', () => {
  const maps = parseRecords('omlj', JSON.stringify([
    { from: 0, to: 4096, fd: 3, delta: 512, perm: 'r-x', name: 'fmap.LOAD0' },
    { from: 256, to: 512, fd: 4, delta: 768, perm: 'r-x', name: 'vmap..text' },
    { from: 1024, to: 1040, fd: 5, delta: 0, perm: 'r--', name: 'vmap.reloc-targets' },
    { from: 2048, to: 2064, fd: 6, delta: 0, perm: 'rw-', name: 'mmap.LOAD1' },
    { from: '18446603336221200384', to: '18446603336221200448', fd: 3, delta: 0, perm: 'r-x', name: 'fmap.LOAD2' },
  ]));
  const offsetIn = offsetsIn(maps, 1600);
  const offset = (table: Table, vaddr: unknown, paddr: number) => describe({ name: 'x', size: 8, vaddr, paddr }, table, offsetIn).physical;
  expect(offset('isj', 0, 512)).toBe(512);
  expect(offset('isj', 260, 772)).toBe(772);
  expect(offset('isj', '18446603336221200400', 16)).toBe(16);
  for (const [vaddr, paddr] of [[0, 0], [1024, 1536], [2048, 2560], [8194, 1200], [1100, 1612]]) {
    expect(offset('isj', vaddr, paddr), String(vaddr)).toBeNull();
  }
  expect(offset('iSj', 8194, 1200)).toBe(1200);
  expect(offset('iSj', 0, 0)).toBeNull();
  expect(offset('iSj', 8194, 1600)).toBeNull();
  expect(offset('iSj', '18446744073709551615', 1200)).toBe(1200);
});

const overlays = [
  { from: 0x400000, to: 0x400210, fd: 3, delta: 0, perm: 'r-x', name: 'fmap.LOAD0' },
  { from: 0x500000, to: 0x5000c0, fd: 3, delta: 0x300, perm: 'r-x', name: 'fmap.LOAD1' },
  { from: 0x500000, to: 0x500080, fd: 3, delta: 0x400, perm: 'r-x', name: 'fmap.LOAD2' },
];

it('gives what lies under another segment no address, but its place in the file', () => {
  const maps = parseRecords('omlj', JSON.stringify(overlays));
  const row = (table: Table, vaddr: unknown, paddr: number) => {
    const { exact, address, covered, physical } = describe({ name: 'x', size: 8, vaddr, paddr }, table, offsetsIn(maps, 0x600), coveredIn(maps));
    expect(exact === null, String(vaddr)).toBe(address === null);
    return [exact, covered, physical];
  };
  for (const table of ['isj', 'iEj', 'iSj', 'iSSj'] as const) {
    expect(row(table, 0x500000, 0x300)).toEqual([null, '0x500000', 0x300]);
    expect(row(table, 0x500000, 0x400)).toEqual(['0x500000', null, 0x400]);
    expect(row(table, 0x5000a0, 0x3a0)).toEqual(['0x5000a0', null, 0x3a0]);
  }
  expect(row('izzj', '18446744073709551615', 0x340)).toEqual([null, '0x500040', 0x340]);
  expect(row('izzj', '18446744073709551615', 0x500)).toEqual([null, null, 0x500]);
  expect(row('omlj', 0x500000, 0x300)).toEqual(['0x500000', null, 0x300]);
});

it('takes the address of a covered row away for the page and says where it would be', () => {
  const sections = [{ name: '.first', vaddr: 0x500000, paddr: 0x300 }, { name: '.second', vaddr: 0x500000, paddr: 0x400 }];
  expect(withoutCovered(sections, { maps: overlays })).toEqual([{ name: '.first', vaddr: null, covered: '0x500000', paddr: 0x300 }, sections[1]]);
  expect(withoutCovered(sections, { maps: overlays.slice(0, 1) })).toBe(sections);
  expect(withoutCovered(sections, null)).toBe(sections);
});

it('many segments over each other and many strings are read at once', () => {
  const maps = Array.from({ length: 20_000 }, (_, i) => ({ id: i + 1, fd: 3, from: 0x400000 + i * 16, to: 0x600000 + i * 16, delta: 0, perm: 'r--', name: 'fmap.LOAD' + i }));
  maps.push({ id: 20_001, fd: 4, from: 0x400000, to: 0x10400000, delta: 0, perm: 'r--', name: 'mmap.bss' });
  const strings = Array.from({ length: 50_000 }, (_, i) => ({ vaddr: null, paddr: 0x120000 + i * 8 }));
  expect(withoutCovered(strings, { maps }).at(-1)).toEqual({ vaddr: null, paddr: 0x120000 + 49_999 * 8, covered: '0x' + (0x520000 + 49_999 * 8).toString(16) });
});

it('finds covered strings and symbols by their place in the file', async () => {
  const answers: Record<string, unknown> = {
    omlj: overlays,
    isj: [{ name: 'first', type: 'FUNC', vaddr: 0x500000, paddr: 0x300 }, { name: 'second', type: 'FUNC', vaddr: 0x500000, paddr: 0x400 }],
    izzj: [{ string: 'covered greeting', vaddr: '18446744073709551615', paddr: 0x340, type: 'ascii' }],
  };
  const run = (command: string) => JSON.stringify(answers[command] ?? []);
  const found = async (domain: 'symbols' | 'strings', query: string) =>
    (await searchRecords(run, { domain, query }, { imageSize: 0x600, analyzed: true })).hits.map(({ label, address, covered, offset }) => [label, address, covered, offset]);
  expect(await found('symbols', 'first')).toEqual([['first', null, '0x500000', 0x300]]);
  expect(await found('symbols', 'second')).toEqual([['second', '0x500000', undefined, 0x400]]);
  expect(await found('strings', 'covered')).toEqual([['covered greeting', null, '0x500040', 0x340]]);
});

it('splits header, hash, version and map reports into rows', () => {
  const [type] = parseRecords('ihj', '[{"name":"Type","vaddr":16,"paddr":16,"comment":"0x0003","format":"x","pf":[{"value":4294967295}]}]');
  expect(type).toEqual({ name: 'Type', vaddr: 16, paddr: 16, comment: '0x0003', format: 'x' });
  expect(describe(type, 'ihj')).toMatchObject({ name: 'Type', detail: '0x0003', address: null, exact: null, physical: 16 });
  const [hash] = parseRecords('iTj', '{"md5":"44009794","crc32":"22c17386"}');
  expect(describe(hash, 'iTj')).toMatchObject({ name: 'md5', detail: '44009794', address: null, physical: null });
  const elf = parseRecords('iVj', JSON.stringify({
    versym: [{ address: 1296, offset: 1296, entries: [{ idx: 1, value: '2 (GLIBC_2.34)' }] }],
    verneed: [{ address: 1312, offset: 1312, entries: [{ idx: 1312, vn_version: 1, file_name: 'libc.so.6', cnt: 1,
      vernaux: [{ idx: 1328, name: 'GLIBC_2.34', flags: 'none', version: 2 }] }] }],
  })).map(row => describe(row, 'iVj'));
  expect(elf.map(row => [row.name, row.detail])).toEqual([['symbol 1', '2 (GLIBC_2.34)'], ['GLIBC_2.34', 'libc.so.6']]);
  const pe = parseRecords('iVj', '{"VS_FIXEDFILEINFO":{"FileVersion":"1.2.0.0"},"StringTable":{"CompanyName":"Example"}}');
  expect(pe.map(row => describe(row, 'iVj')).map(row => [row.name, row.detail]))
    .toEqual([['FileVersion', '1.2.0.0'], ['CompanyName', 'Example']]);
  for (const nothing of ['{}', '\n']) expect(parseRecords('iVj', nothing)).toEqual([]);
  const maps = JSON.stringify([
    { map: 1, fd: 4, delta: 0, from: 4096, to: 8192, perm: 'rw-', name: 'mmap.LOAD1' },
    { map: 2, fd: 3, delta: 512, from: 0, to: 4096, perm: 'r-x', name: 'fmap.LOAD0' },
  ]);
  expect(parseRecords('omlj', maps).map(row => describe(row, 'omlj'))).toMatchObject([
    { name: 'mmap.LOAD1', detail: 'rw-', exact: '0x1000', destination: null, target: null, physical: null },
    { name: 'fmap.LOAD0', detail: 'r-x', exact: '0x0', destination: null, target: null, physical: 512 },
  ]);
  const raw = { arch: 'arm', bits: 32, bigEndian: false, base: 16384 };
  const [whole] = parseRecords('omlj', '[{"map":1,"fd":3,"delta":0,"from":16384,"to":16640,"perm":"r-x","name":""}]', raw);
  expect(describe(whole, 'omlj')).toMatchObject({ exact: '0x4000', physical: 0 });
});

it('lists system calls, registers and instruction descriptions', () => {
  const [call] = parseRecords('aslj', '[{"name":"mmap","swi":128,"num":9}]').map(row => describe(row, 'aslj'));
  expect(call).toMatchObject({ name: 'mmap', detail: '9', address: null, exact: null });
  const profile = { alias_info: [{ role: 0, role_str: 'PC', reg: 'rip' }, { role: 23, role_str: 'SN', reg: 'rax' }],
    reg_info: [{ type: 0, type_str: 'gpr', name: 'rax', size: 64, offset: 640 }, { type: 4, type_str: 'flg', name: 'cf', size: 1, offset: 1088 }] };
  const registers = parseRecords('arpj', JSON.stringify(profile));
  expect(registers).toEqual([{ name: 'rax', type: 'gpr', size: 64, bit_offset: 640, roles: ['SN'] }, { name: 'cf', type: 'flg', size: 1, bit_offset: 1088 }]);
  expect(registers.map(row => describe(row, 'arpj'))).toMatchObject([
    { name: 'rax', detail: 'gpr, 64 bits, SN', exact: null }, { name: 'cf', detail: 'flg, 1 bit', exact: null },
  ]);
  const words = parseRecords('aoda', 'streq=store if Z set (a=b)\nnop=no operation\n').map(row => describe(row, 'aoda'));
  expect(selectRecords(words, 'a=b')).toMatchObject([{ name: 'streq', detail: 'store if Z set (a=b)' }]);
  expect([parseRecords('aslj', '[]'), parseRecords('aoda', '\n')]).toEqual([[], []]);
  expect(() => parseRecords('aoda', 'no description here')).toThrow('Unexpected table format');
});

it('names the versions that a file needs and defines, and the texts of a windows resource', () => {
  const versym = [{ address: 1012, offset: 1012, entries: ['0 (*local*)', '1 (*global*)', '3 (V_1.1)', '2 (V_1.0)', '4 (V_1.0)', '3 (V_1.1)']
    .map((value, idx) => ({ idx, value })) }];
  const need = (file_name: string, ...names: string[]) => ({ idx: 0, vn_version: 1, file_name, cnt: names.length,
    vernaux: names.map((name, i) => ({ idx: i, name, flags: 'none', version: 4 + i })) });
  expect(versionSummary({ versym, verneed: [{ address: 1, offset: 1, entries: [need('libb.so', 'V_1.0', 'V_9'), need('libc.so.6')] }] })).toEqual({
    needed: [{ library: 'libb.so', versions: ['V_1.0', 'V_9'] }, { library: 'libc.so.6', versions: [] }], defined: ['V_1.1', 'V_1.0'],
  });
  expect(versionSummary({ VS_FIXEDFILEINFO: { FileVersion: '1.2.3.4' }, StringTable: { ProductName: 'café 東京' } }))
    .toEqual({ needed: [], defined: [], fixed: { FileVersion: '1.2.3.4' }, strings: { ProductName: 'café 東京' } });
  for (const nothing of [{}, null, undefined, []]) expect(versionSummary(nothing)).toEqual({ needed: [], defined: [] });
});

it('says for every table where its rows come from', () => {
  for (const table of Object.keys(tables) as Table[]) expect(tableSources[table], table).toMatch(/^[A-Z].{10,}[^.]$/);
  expect(tableSources.isj).toBe('Read from the file');
  expect(tableSources.axlj).toMatch(/analysis/);
  expect(tableSources.tj).toMatch(/type database/);
});

it('lists the bases, tables, methods and fields of a class with their addresses', () => {
  const none = '18446744073709551615';
  const [square] = parseRecords('aclj', JSON.stringify([{ name: 'Square', bases: [{ id: '0', name: 'Shape', offset: 0 }, { id: '1', name: 'Named', offset: 16 }],
    vtables: [{ id: '0', addr: 4210048, offset: 0 }], methods: [
      { name: 'area', addr: 4198994, type: 'VIRTUAL', vtable_offset: 0 }, { name: '~Square', addr: 1, type: 'V_DESTRUCTOR', vtable_offset: 8 },
      { name: 'inherited', addr: 5, type: 'DEFAULT' }] }]).replace('"addr":5', '"addr":' + none));
  expect(describe(square, 'aclj')).toMatchObject({ name: 'Square', detail: ': Shape, Named', address: null, exact: null });
  expect(membersOf(square, 'aclj')).toEqual([
    { kind: 'base', name: 'Shape', address: null, detail: '' },
    { kind: 'base', name: 'Named', address: null, detail: 'at +0x10' },
    { kind: 'vtable', name: 'vtable', address: '0x403d80', detail: '' },
    { kind: 'method', name: 'area', address: '0x401252', detail: 'virtual, vtable at +0x0' },
    { kind: 'method', name: '~Square', address: '0x1', detail: 'virtual destructor, vtable at +0x8' },
    { kind: 'method', name: 'inherited', address: null, detail: '' },
  ]);
  const [java] = parseRecords('icj', JSON.stringify([{ classname: 'Fixture', addr: 0, visibility: 'public', super: 'Object',
    methods: [{ name: 'Fixture.answer', flags: ['static', 'public'], addr: 129 }], fields: [{ name: 'count', type: 'I', flags: ['static'], addr: 72 }, { name: 'bare', addr: 8 }] }]));
  expect(describe(java, 'icj')).toMatchObject({ name: 'Fixture', detail: ': Object', exact: '0x0' });
  expect(membersOf(java, 'icj')).toEqual([
    { kind: 'base', name: 'Object', address: null, detail: '' },
    { kind: 'method', name: 'Fixture.answer', address: '0x81', detail: 'static, public' },
    { kind: 'field', name: 'count', address: '0x48', detail: 'I, static' },
    { kind: 'field', name: 'bare', address: '0x8', detail: '' },
  ]);
  const [shape] = parseRecords('icj', '[{"classname":"Shape","addr":' + none + ',"methods":[],"fields":[]}]');
  expect(describe(shape, 'icj')).toMatchObject({ name: 'Shape', detail: '', address: null, exact: null, target: null, physical: null });
  expect(membersOf(shape, 'icj')).toEqual([]);
  expect(membersOf({ name: 'main', vaddr: 1 }, 'isj')).toEqual([]);
});

it('places the base relocations of a windows program at its base', () => {
  const read = [{ name: 'pe_00001005', type: 'IMAGE_REL_BASED_HIGHLOW', vaddr: 4101, paddr: 1029 }, { name: 'counter', type: 'IMAGE_REL_AMD64_REL32', vaddr: 270, paddr: 530 }];
  expect(placeRelocations(read, 0x400000).map(row => describe(row, 'irj'))).toMatchObject([
    { value: { ...read[0], address: '0x401005' }, exact: '0x401005', detail: 'IMAGE_REL_BASED_HIGHLOW' }, { value: read[1], exact: '0x10e' }]);
  expect(placeRelocations(read, '18446744071562067968').map(row => describe(row, 'irj').exact)).toEqual(['0xffffffff80001005', '0x10e']);
  expect(placeRelocations(read, undefined)).toEqual(read);
});

it('tells resources of one name apart by their type', () => {
  const [icon, manifest] = [['ICON', 'LANG_NEUTRAL'], ['MANIFEST', 'LANG_ENGLISH']].map(([type, lang], index) => ({ name: '1', index, type, lang, vaddr: 4276816 }));
  expect([icon, manifest].map(row => describe(row, 'iRj').detail)).toEqual(['ICON, LANG_NEUTRAL', 'MANIFEST, LANG_ENGLISH']);
});

it('links imports and relocations in both directions', () => {
  const relocations = [
    { name: 'printf', vaddr: 16384, paddr: 12288, target_vaddr: 16424 },
    { name: 'printf', vaddr: '18446603336221200384', paddr: 12296, target_vaddr: 0, sym_va: 80 },
    { name: 'inc', vaddr: 25, sym_va: 4096 },
    { name: 'unknown', vaddr: 26, sym_va: 0 },
    { vaddr: 15824 },
  ];
  expect(relocations.map(row => describe(row, 'irj').destination)).toEqual(['0x4028', '0x0', '0x1000', null, null]);
  expect(linkImports([{ name: 'printf', plt: 4144 }, { name: 'missing' }], relocations)).toEqual([
    { name: 'printf', plt: 4144, relocations: ['0x4000', '0xffff800000001000'] },
    { name: 'missing', relocations: [] },
  ]);
});

it('validates raw target bounds and preserves the profile in portable projects', async () => {
  const target = { ...targets[0], base: 4096 };
  validateTarget(target, 4);
  expect(() => validateTarget({ ...target, base: Number.MAX_SAFE_INTEGER - 1 }, 2)).toThrow();
  for (const arch of ['', 'x86;wx 00', 'x86 @ 0']) expect(() => validateTarget({ ...target, arch })).toThrow();
  const bundle = await writeProject('input', Uint8Array.of(1), Uint8Array.of(2), {
    runtime: 'test',
    target,
    achievedDepth: 0,
  });
  expect((await readProject(bundle))?.metadata?.target).toEqual(target);
});

it('rejects ambiguous, unordered and out-of-file raw regions', async () => {
  const target = { ...targets[3], base: 4096 };
  const first = { offset: 0, address: 4096, size: 8 };
  const second = { offset: 12, address: 8192, size: 4 };
  for (const regions of [
    [],
    [second],
    [first, { ...second, offset: 7 }],
    [first, { ...second, address: 4100 }],
    [first, { ...second, size: 5 }],
    [first, { ...second, size: 0 }],
    [first, { ...second, offset: 9.2 }],
  ]) {
    expect(() => validateTarget({ ...target, regions }, 16)).toThrow();
  }
  const mapped = { ...target, regions: [first, second] };
  const bundle = await writeProject('regions', new Uint8Array(16), Uint8Array.of(2), {
    runtime: 'test',
    target: mapped,
    achievedDepth: 0,
  });
  expect((await readProject(bundle))?.metadata?.target).toEqual(mapped);
});

it('names the function of another library that an export of a pe stands for', () => {
  const row = { name: 'fwd', type: 'NOTYPE', bind: 'GLOBAL', vaddr: 0x180001079, paddr: 0x279, forwarder: 'KERNEL32.Beep' };
  expect([describe(row, 'iEj').detail, describe(row, 'isj').detail]).toEqual(['forwarded to KERNEL32.Beep', 'forwarded to KERNEL32.Beep']);
  expect(describe({ ...row, forwarder: undefined }, 'iEj').detail).toBe('GLOBAL');
});
