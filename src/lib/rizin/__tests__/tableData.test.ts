import { expect, it, vi } from 'vitest';
import { csvTable, exportedProject, exportTable } from '../../../../mcp/src/exportManifest';
import { computeFileHash } from '../analysisCache';
import { displayCell, fileOffset, lastByte, tableAddress, tableContent, tableRows, type Column } from '../tableData';

type Item = { name: string; address?: number | string; size?: number };
const columns: Column<Item>[] = [
  { title: 'Name', value: row => row.name },
  { title: 'Address', kind: 'address', value: row => row.address },
  { title: 'Size', kind: 'number', value: row => row.size },
];
const entries = [
  { name: 'zero', address: 0, size: 0 },
  { name: 'unknown' },
  { name: 'item10', address: '18446603336221200385', size: 10 },
  { name: 'item2', address: '0xffff800000001000', size: 2 },
  { name: 'sentinel', address: '18446744073709551615' },
];

function tableCsv<T>(columns: Column<T>[], rows: readonly T[]) {
  const { titles, cells } = tableContent(columns, rows);
  return csvTable(titles, cells);
}

it('keeps zero, omits invalid or missing native offsets and bounds file links', () => {
  expect(tableAddress(0)).toBe('0x0');
  for (const value of [undefined, null, -1, 2 ** 53, '18446744073709551615']) expect(tableAddress(value)).toBeNull();
  expect(fileOffset('0x0', 1)).toBe(0);
  expect(fileOffset(1, 1)).toBeNull();
  expect(fileOffset('0x20000000000001', 3)).toBeNull();
  expect(lastByte('0xffff800000001000', 2)).toBe('0xffff800000001001');
  expect(lastByte(0, 0)).toBeNull();
  expect(lastByte('0xfffffffffffffffe', 2)).toBeNull();
});

it('sorts by exact numeric value, preserves native ties and places absent values last', () => {
  const ordered = (column: number, descending: boolean) =>
    tableRows(entries, columns)('', { column, descending }).map(row => row.name);
  expect(ordered(1, true)).toEqual(['item10','item2','zero','unknown','sentinel']);
  expect(ordered(1, false)).toEqual(['zero','item2','item10','unknown','sentinel']);
  expect(ordered(2, false)).toEqual(ordered(1, false));
  expect(ordered(0, false).slice(0, 2)).toEqual(['item2', 'item10']);
  expect(tableRows(entries, columns)('', null)).toBe(entries);
  expect(entries[1].name).toBe('unknown');
});

it('filters labels and both address forms and exports the complete filtered table', () => {
  for (const query of ['ITEM10', '0xFFFF800000001001', '18446603336221200385']) {
    expect(tableRows(entries, columns)(query, null)).toEqual([entries[2]]);
  }
  const many = Array.from({ length: 3100 }, (_, i) => ({ name: 'entry' + i, address: i }));
  const sorted = tableRows(many, columns)('entry', { column: 1, descending: true });
  const csv = tableCsv(columns, sorted).trimEnd().split('\r\n');
  expect(csv).toHaveLength(3101);
  expect(csv[csv.length - 1]).toBe('"entry0","0x0",');
  expect(csv[1]).toContain('"entry3099"');
  expect(displayCell(columns[1], entries[1])).toBeNull();
});

it('finds an address the way a table writes it, with zeros in front', () => {
  const rows = [{ name: 'one', address: 0x401115 }, { name: 'two', address: 0x1401115 }, { name: 'null', address: 0 }, { name: '00401115.txt' }];
  const found = (query: string) => tableRows(rows, columns)(query, null).map(row => row.name);
  expect(found('00401115')).toEqual(['one', '00401115.txt']);
  expect(found('0x00401115')).toEqual(['one']);
  expect(found('0040')).toEqual(['one', '00401115.txt']);
  expect(found('401115')).toEqual(['one', 'two', '00401115.txt']);
  expect(found('00000000')).toEqual(['null']);
});

it('lists, finds and exports every address of one cell and sorts by the first', () => {
  const rows = [{ name: 'two', at: [32, '0xffff800000001000'] }, { name: 'none', at: [] }, { name: 'one', at: [16] }];
  const slots: Column<(typeof rows)[number]>[] = [
    { title: 'Name', value: row => row.name }, { title: 'Slot', kind: 'address', value: row => row.at },
  ];
  expect(rows.map(row => displayCell(slots[1], row))).toEqual(['0x20 0xffff800000001000', null, '0x10']);
  const select = tableRows(rows, slots);
  expect(select('', { column: 1, descending: false }).map(row => row.name)).toEqual(['one', 'two', 'none']);
  for (const query of ['0xffff800000001000', '18446603336221200384']) expect(select(query, null)).toEqual([rows[0]]);
  expect(tableCsv(slots, [rows[0]])).toContain('"two","0x20 0xffff800000001000"');
});

it('keeps a formula in the middle of a text as text, for a spreadsheet that splits rows at other signs', () => {
  const csv = csvTable(['name'], ['a;=1+1;b', 'a; =1+1', 'a\t@SUM(1)', 'a\r\n-1', 'a\n\n+1', 'a;b=1', 'a,=1'].map(name => [name]));
  expect(csv.split('"\r\n"').slice(1)).toEqual(["a;'=1+1;b", "a;' =1+1", "a\t'@SUM(1)", "a\r\n'-1", "a\n\n'+1", 'a;b=1', 'a,=1"\r\n']);
});

it('keeps the wide signs that a spreadsheet can take for a formula as text', () => {
  const csv = csvTable(['name'], ['＝1+1', ' ＋1', '－1', '＠SUM(1)', 'a＝1'].map(name => [name]));
  expect(csv).toBe('"name"\r\n"\'＝1+1"\r\n"\' ＋1"\r\n"\'－1"\r\n"\'＠SUM(1)"\r\n"a＝1"\r\n');
});

it('quotes line breaks, delimiters, embedded quotes and spreadsheet expressions', () => {
  const rows = [{ name: '雪, "quoted"\nnext' }, { name: ' =2+2' }, { name: '@test' }];
  const csv = tableCsv(columns, rows);
  expect(csv).toContain('"雪, ""quoted""\nnext",,');
  expect(csv).toContain('"\' =2+2",,');
  expect(csv).toContain('"\'@test",,');
});

it('orders names by value, without regard to case, accents or leading zeros', () => {
  const rows = ['b', 'item2', 'Item10', 'é', 'A', 'item010', 'f', 'item003', 'item9007199254740993', 'item9007199254740992', '7z']
    .map(name => ({ name }));
  expect(tableRows(rows, columns)('', { column: 0, descending: false }).map(row => row.name))
    .toEqual(['7z', 'A', 'b', 'é', 'f', 'item2', 'item003', 'Item10', 'item010', 'item9007199254740992', 'item9007199254740993']);
});

it('does not match a query across two columns', () => {
  const select = tableRows([{ name: 'read', address: 16 }], columns);
  expect(select('read', null)).toHaveLength(1);
  expect(select('read0x10', null)).toEqual([]);
  expect(select('d 0', null)).toEqual([]);
});

it('reads every cell once, however often the table is filtered and sorted', () => {
  const value = vi.fn((row: Item) => row.name);
  const select = tableRows(entries, [{ title: 'Name', value }]);
  select('item', null);
  select('', { column: 0, descending: false });
  value.mockClear();
  expect(select('item1', { column: 0, descending: false })).toEqual([entries[2]]);
  expect(select('item', { column: 0, descending: false })).toEqual([entries[3], entries[2]]);
  expect(value).not.toHaveBeenCalled();
});

const text = (data: Uint8Array) => new TextDecoder().decode(data);
const fileHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

it('exports a table with what it was made from, and the same bytes every time', async () => {
  const reports: Record<string, string> = { oblj: '[{}]', iIj: '{"class":"ELF64","arch":"x86","bits":64,"endian":"LE","baddr":4194304}' };
  const setting = (name: string, value: string, opened?: string) => ({ name, type: 'string', value, opened });
  const write = async (format: 'json' | 'csv' | 'md') => exportTable(format, 'named-items.' + format, { project: exportedProject(command => reports[command], {
    name: 'a`b.elf', size: 0, hash: fileHash, original: 'aa', revision: 'r1', dirty: true, depth: 2, runs: {}, engine: { version: '0.9.1', build: 'js:wasm' },
    settings: [setting('asm.syntax', 'att', 'intel'), setting('asm.bits', '64'), setting('flirt.sig.file', '/home/me/a.sig', '')],
  }) }, { table: 'Named items', command: 'izzj', options: { Encoding: 'utf8', 'Min length': '' }, filter: 'item', sort: { column: 'Address', descending: true }, leftOut: ['notes'] },
  tableContent(columns, tableRows(entries, columns)('item', { column: 1, descending: true })));
  for (const format of ['json', 'csv', 'md'] as const) expect(await write(format)).toEqual(await write(format));

  const manifest = { schema: 1, project: { name: 'a`b.elf', sha256: fileHash, size: 0, original: 'aa', revision: 'r1', unsaved: true, depth: 2,
    settings: { 'asm.syntax': 'att', 'flirt.sig.file': '(local path)' }, engine: { version: '0.9.1', build: 'js:wasm' },
    target: { format: 'ELF64', arch: 'x86', bits: 64, endian: 'LE', base: '0x400000' } },
  table: 'Named items', command: 'izzj', options: { Encoding: 'utf8' }, filter: 'item', sort: { column: 'Address', descending: true }, leftOut: ['notes'], rows: 2 };
  expect(JSON.parse(text((await write('json'))['named-items.json']))).toEqual({ manifest, rows: [entries[2], entries[3]] });
  const files = await write('csv');
  const csv = files['named-items.csv'];
  expect(text(csv).split('\r\n')).toEqual(['"Name","Address","Size"', '"item10","0xffff800000001001","10"', '"item2","0xffff800000001000","2"', '']);
  expect(JSON.parse(text(files['named-items.csv.manifest.json']))).toEqual({ ...manifest, files: { 'named-items.csv': { sha256: await computeFileHash(csv), size: csv.length } } });
  expect(text((await write('md'))['named-items.md'])).toBe(`# Named items

- File: \`\`a\`b.elf\`\`, 0 bytes, SHA-256 ${fileHash}
- The bytes were changed. SHA-256 of the original file aa
- Read as: ELF64, x86, 64-bit, little endian, base 0x400000, Full (aaa)
- Revision: r1, with later changes that are not saved
- Settings: \`asm.syntax=att\`, \`flirt.sig.file=(local path)\`
- Engine: Rizin 0.9.1, build wasm
- Source: \`izzj\`
- Encoding: \`utf8\`
- Filter: \`item\`
- Sorted by: Address, descending
- Rows: 2
- Left out: notes

| Name | Address | Size |
|---|---|---|
| \`item10\` | \`0xffff800000001001\` | \`10\` |
| \`item2\` | \`0xffff800000001000\` | \`2\` |
`);
});

it('keeps names out of a file from being read as markdown', async () => {
  const project = { name: 'x', sha256: 'aa', size: 1, revision: null, depth: 0, engine: {} };
  const names = ['a|b', '![x](http://a)<img>', '`tick`', 'two\nlines'].map(name => ({ name }));
  const files = await exportTable('md', 'names.md', { project }, { table: 'Names' }, tableContent(columns, names));
  expect(text(files['names.md']).split('\n').slice(-5, -1)).toEqual([
    '| `a\\|b` |  |  |', '| `![x](http://a)<img>` |  |  |', '| `` `tick` `` |  |  |', '| `two`<br>`lines` |  |  |']);
});

it('keeps the table whole whatever its titles are', async () => {
  const project = { name: 'x', sha256: 'aa', size: 1, revision: null, depth: 0, engine: {} };
  const titles = ['a|b', '`x` *y*', '<img>'].map((title, i) => ({ title, value: (row: string[]) => row[i] }));
  const files = await exportTable('md', 'a.md', { project }, { table: '[x](http://a)', sort: { column: 'a|b', descending: false } }, tableContent(titles, [['1', '2', '3']]));
  const lines = text(files['a.md']).split('\n');
  expect(lines[0]).toBe('# \\[x\\](http://a)');
  expect(lines).toContain('- Sorted by: a\\|b');
  expect(lines.slice(-4, -1)).toEqual(['| a\\|b | \\`x\\` \\*y\\* | \\<img\\> |', '|---|---|---|', '| `1` | `2` | `3` |']);
});

it('puts the notes and a comparison of a project into its report', async () => {
  const project = { name: 'x', sha256: 'aa', size: 1, revision: null, depth: 0, engine: {} };
  const source = { project, baseline: { ...project, name: 'y' }, summary: 'One difference.' };
  const notes = 'a\n```\n# b';
  const write = async (format: 'json' | 'csv' | 'md') => exportTable(format, 'A.' + format, { project, notes, comparison: {
    source, table: { table: 'Differences' }, content: tableContent(columns, [{ name: 'c' }]) } }, { table: 'Names' }, tableContent(columns, [{ name: 'a' }]));
  const manifest = { schema: 1, project, notes, table: 'Names', rows: 1 };
  const compared = { schema: 1, ...source, table: 'Differences', rows: 1 };
  expect(JSON.parse(text((await write('json'))['A.json']))).toEqual({ manifest, rows: [{ name: 'a' }], comparison: { manifest: compared, rows: [{ name: 'c' }] } });
  const files = await write('csv');
  expect(Object.keys(files)).toEqual(['A.csv', 'A.csv.manifest.json', 'A-comparison.csv', 'A-comparison.csv.manifest.json']);
  expect(JSON.parse(text(files['A-comparison.csv.manifest.json']))).toMatchObject(compared);
  const markdown = text((await write('md'))['A.md']);
  expect(markdown).toContain('\n## Notes\n\n````\na\n```\n# b\n````\n\n| Name |');
  expect(markdown).toMatch(/^# Names\n[^]*\| `a` \| {2}\| {2}\|\n\n# Differences\n\n- Baseline: `y`,[^]*\| `c` \| {2}\| {2}\|\n$/);
});

it('filters and sorts a long table like a short one', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({ name: 'item' + i * 7919 % 5000, address: i * 24, size: i % 10 ? i % 97 : undefined }));
  const select = tableRows(rows, columns);
  const plain = rows.map((row, i) => ({ row, i, name: Number(row.name.slice(4)) }));
  const wanted = (keep: (row: typeof rows[number]) => boolean) => plain.filter(({ row }) => keep(row));
  expect(select('item49', null)).toEqual(wanted(row => row.name.startsWith('item49')).map(({ row }) => row));
  expect(select('item49', { column: 0, descending: true })).toEqual(
    wanted(row => row.name.startsWith('item49')).sort((a, b) => b.name - a.name).map(({ row }) => row));
  expect(select('', { column: 2, descending: false })).toEqual(
    plain.sort((a, b) => (a.row.size ?? Infinity) - (b.row.size ?? Infinity) || a.i - b.i).map(({ row }) => row));
  expect(select('0x' + (4999 * 24).toString(16), null)).toEqual([rows[4999]]);
});
