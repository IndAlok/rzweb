import { describe, expect, it } from 'vitest';
import { displayCell } from '@/lib/rizin/tableData';
import { infoSheet, type InfoTable } from '../infoFacts';

const core = { file: '/work/a.elf', size: 1500, fd: 3, mode: 'r-x', iorw: false, block: 256, format: 'elf64', humansz: '1.5K' };
const binaryInfo = {
  arch: 'x86', bits: 64, endian: 'LE', class: 'ELF64', baddr: 0x400000, laddr: 0, lang: 'c', static: false, stripped: true, binsz: 1200,
  canary: true, nx: true, pic: false, pie: false, relro: 'partial', minopsz: 1, maxopsz: 16, pcalign: 4, checksums: { md5: 'aa', entropy: 5.5 },
};
const sheetOf = (more: object, size = 1500) => infoSheet({ overview: { core, bin: {} }, binaryInfo, ...more }, size)!;
const group = (title: string, more: object = {}, size?: number) => Object.fromEntries(
  sheetOf(more, size).groups.find(group => group.title === title)?.facts.map(({ name, text }) => [name, text]) ?? []);
const read = ({ columns, rows }: InfoTable) => rows.map(row => Object.fromEntries(columns.map(column => [column.title, displayCell(column, row)])));

describe('infoSheet', () => {
  it('has the name of the file as it was chosen', () => {
    expect(infoSheet({ core: { ...core, file: '/work/____.elf' } }, 0, undefined, 'שלום.elf')!.groups[0].facts[0]).toMatchObject({ name: 'Name', text: 'שלום.elf' });
  });

  it('sorts what rizin says into groups and says it in words', () => {
    expect(sheetOf({}).groups.map(({ title }) => title)).toEqual(['File', 'Format', 'Build', 'Processor', 'Protections', 'Hashes', 'Opened in Rizin as']);
    expect(group('File')).toEqual({ Name: 'a.elf', Size: '1,500 bytes' });
    expect(group('Opened in Rizin as').Path).toBe('/work/a.elf');
    expect(group('Build')).toEqual({ Language: 'c', Linking: 'dynamic', Symbols: 'stripped' });
    expect(group('Processor')).toEqual({
      Architecture: 'x86', 'Word size': '64 bits', 'Byte order': 'little endian', 'Instruction length': '1 to 16 bytes', 'Instruction start': 'every 4 bytes',
    });
    expect(group('Protections')).toEqual({ Canary: 'on', NX: 'on', PIE: 'off', RELRO: 'partial' });
    const links = sheetOf({}).groups[1].facts.filter(({ address }) => address).map(({ name }) => name);
    expect([group('Format')['Load address'], links]).toEqual(['0x0', ['Base address']]);
  });
  it('claims nothing about how raw bytes were built', () => {
    const raw = { binaryInfo: { baddr: 0, bits: 64, endian: 'LE', static: true, stripped: false, linenum: false, canary: false, pie: false, nx: false, havecode: false, pcalign: 1 } };
    expect(sheetOf(raw).groups.map(({ title }) => title)).toEqual(['File', 'Format', 'Processor', 'Opened in Rizin as']);
    expect(group('Format', raw).Class).toBe('none, raw bytes');
  });
  it('shows what it does not know, with the name that rizin gave it', () => {
    const { 'Some new Flag': flag, Pic: pic } = group('Format', { binaryInfo: { ...binaryInfo, some_newFlag: true } });
    expect([flag, pic]).toEqual(['Yes', 'No']);
    expect(sheetOf({ carrier: { ship_date: 'may' } }).more).toEqual([{ title: 'Carrier', facts: [{ name: 'Ship date', text: 'may' }] }]);
    expect(sheetOf({ carriers: [{ name: 'a', weight: 3 }] }).tables.map(read)).toEqual([[{ Name: 'a', Weight: '3' }]]);
  });
  it('has a column for what only a late row says', () => {
    const relocations = Array.from({ length: 1500 }, (_, i) => ({ name: 'r' + i, vaddr: i + 1, ...(i === 1400 && { addend: 8 }) }));
    expect(sheetOf({ relocations }).tables[0].columns.map(({ title }) => title)).toEqual(['Name', 'Address', 'Addend']);
  });
  it('leaves out what is missing', () => {
    const { groups, entries, tables, more, libraries } = infoSheet({ overview: { core: { file: 'raw' } }, binaryInfo: { nx: null, lang: '' } })!;
    expect(groups).toEqual([{ title: 'File', facts: [{ name: 'Name', text: 'raw' }] }]);
    expect([entries.rows, tables, more, libraries]).toEqual([[], [], [], []]);
    expect(infoSheet(null)).toBeNull();
    expect(group('Processor', { binaryInfo: { minopsz: 4, maxopsz: 4 } })).toEqual({ 'Instruction length': '4 bytes' });
  });
  it('says why there are no hashes yet', () => {
    const hashes = (digests: object | string) => infoSheet({ binaryInfo: {} }, 1, digests as string)!.groups.find(({ title }) => title === 'Hashes')?.facts;
    expect(hashes('Reading the file\u2026')).toEqual([{ name: 'State', text: 'Reading the file\u2026' }]);
    expect(hashes({ sha256: 'ab', xxhash: 'cd' })).toEqual([{ name: 'SHA-256', text: 'ab' }, { name: 'Xxhash', text: 'cd' }]);
    expect(hashes({})).toBeUndefined();
  });
  it('says both sizes only when rizin has another one', () => {
    expect(group('File', {}, 2048)).toEqual({ Name: 'a.elf', Size: '2,048 bytes', 'Size in Rizin': '1,500 bytes' });
  });
  it('lists every entry point once, with main and a base address only when it is another one', () => {
    const start = { vaddr: 0x401000, paddr: 0x1000, baddr: 0x400000, laddr: 0, type: 'program' };
    const init = { ...start, vaddr: 0x401100, paddr: 0x1100, type: 'init' };
    const { entries } = sheetOf({ entries: [start, init], initFini: [init], mainAddress: { vaddr: 0x401200, paddr: 0x1200 } }, 0x2000);
    expect(read(entries)).toEqual([
      { Kind: 'Entry point', Address: '0x401000', 'File offset': '0x1000' }, { Kind: 'Initializer', Address: '0x401100', 'File offset': '0x1100' },
      { Kind: 'main', Address: '0x401200', 'File offset': '0x1200' },
    ]);
    const moved = sheetOf({ entries: [{ ...start, baddr: 0x10000 }] }, 0x2000).entries;
    expect(read(moved)[0].Baddr).toBe('0x0000000000010000');
    expect(sheetOf({ mainAddress: { vaddr: '18446744073709551615', paddr: 0 } }).entries.rows).toEqual([]);
  });
  it('puts the versions that the file needs beside their library', () => {
    const { libraries, defined } = sheetOf({
      libraries: ['libc.so.6', 'libm.so.6'],
      versionInfo: {
        verneed: [{ entries: [{ file_name: 'libc.so.6', vernaux: [{ name: 'GLIBC_2.34', version: 3 }] }, { file_name: 'libdl.so.2', vernaux: [{ name: 'GLIBC_2.2.5', version: 4 }] }] }],
        versym: [{ entries: [{ idx: 0, value: '0 (LOCAL)' }, { idx: 1, value: '3 (GLIBC_2.34)' }, { idx: 2, value: '2 (OWN_1)' }] }],
      },
    });
    expect(libraries).toEqual([{ name: 'libc.so.6', versions: ['GLIBC_2.34'] }, { name: 'libm.so.6', versions: [] }, { name: 'libdl.so.2', versions: ['GLIBC_2.2.5'] }]);
    expect(defined).toEqual(['OWN_1']);
  });
  it('leaves the address of a header field out where it is the file offset', () => {
    const titles = (headerFields: object[]) => sheetOf({ headerFields }).tables[0].columns.map(({ title }) => title);
    expect(titles([{ name: 'ELF', vaddr: 0, paddr: 0, comment: 'x' }])).toEqual(['Name', 'Value', 'File offset']);
    expect(titles([{ name: 'ELF', vaddr: 0x400000, paddr: 0, comment: 'x' }])).toEqual(['Name', 'Value', 'File offset', 'Vaddr']);
  });
  it('reads the rarer forms of a field', () => {
    expect(group('Protections', { binaryInfo: { NX: true, relro: 'no' } })).toEqual({ NX: 'on', RELRO: 'off' });
    expect(group('Processor', { binaryInfo: { minopsz: 4 } })).toEqual({ 'Instruction length': '4 bytes' });
    const [relocations] = sheetOf({ relocations: [{ name: 'a', vaddr: 16, sym_va: 0 }, { name: 'b', vaddr: 32, sym_va: 48 }] }).tables;
    expect(read(relocations).map(row => row['Symbol address'])).toEqual([null, '0x30']);
    const [based] = sheetOf({ binaryInfo: { baddr: 0x400000 }, relocations: [{ name: 'c', type: 'IMAGE_REL_BASED_HIGHLOW', vaddr: 0x1005 }] }).tables;
    expect(read(based)[0].Address).toBe('0x401005');
  });
  it('shows the value of a note, or how long it is', () => {
    const notes = [{ owner: 'GNU', type: 'Build ID', size: 20, value: 'ab12' }, { owner: 'Own', type: '7', size: 1 }];
    expect(sheetOf({ notes: { notes } }).more).toEqual([{ title: 'Notes', facts: [
      { name: 'GNU Build ID', text: 'ab12', note: '20 bytes' }, { name: 'Own 7', text: '1 byte' },
    ] }]);
  });
  it('says once that no relocation is for an indirect function', () => {
    const plain = { name: 'puts', type: 'ADD_64', vaddr: 0x4000, paddr: 0x3000, is_ifunc: false };
    const [none] = sheetOf({ relocations: [plain] }, 0x4000).tables;
    expect([none.columns.map(({ title }) => title), none.note]).toEqual([['Name', 'Type', 'Address', 'File offset'], 'None of them is for an indirect function.']);
    const [some] = sheetOf({ relocations: [plain, { ...plain, is_ifunc: true }] }, 0x4000).tables;
    expect([read(some).map(row => row.Indirect), some.note]).toEqual([['no', 'yes'], undefined]);
  });
  it('writes an address that fills 64 bits as it is', () => {
    const facts = sheetOf({ binaryInfo: { ...binaryInfo, baddr: '18446603336221196288' } }).groups.find(({ title }) => title === 'Format')!.facts;
    expect(facts.find(({ name }) => name === 'Base address')).toEqual({ name: 'Base address', text: '0xffff800000000000', address: '0xffff800000000000' });
  });
});
