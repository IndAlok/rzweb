import { expect, it } from 'vitest';
import { addressDigits, filterExamples, fitColumns, nameColumn, rowFile, rowPlaces, rowText, sampleRows, textPlaces, widestValue, type DataColumn } from '../tableLayout';

interface Row { at?: number | string | (number | string)[]; name?: string; offset?: number | string; size?: number; note?: string }
const columns: DataColumn<Row>[] = [
  { title: 'Address', kind: 'address', value: row => row.at },
  { title: 'Name', main: true, value: row => row.name },
  { title: 'File offset', kind: 'file', value: row => row.offset },
  { title: 'Size', kind: 'number', value: row => row.size },
  { title: 'Note', value: row => row.note },
];
const fit = (rows: Row[], chosen = {}) => fitColumns(columns, rows, columns.map(column => addressDigits(column, rows)), chosen);

it('gives numbers and addresses the room they need and texts at least a part of theirs', () => {
  const [address, name, offset, size, note] = fit([{ at: 16, name: 'x'.repeat(300), size: 1234567, note: 'short' }, { at: '0xffff800000001000' }]);
  expect(address).toEqual({ least: 16, most: 16 });
  expect(offset.least).toBeGreaterThanOrEqual(8);
  expect(size.least).toBe(7);
  expect(name).toEqual({ least: 20, most: 300 });
  expect(note.most).toBeLessThan(10);
  expect(fit([{ at: [16, 32, 48, 64, 80] }])[0].least).toBe(3 * 8 + 2 + 11);
});

it('keeps a width that somebody chose', () => {
  expect(fit([{ name: 'x'.repeat(300) }], { Name: 12 })[1]).toEqual({ least: 12, most: 12 });
});

it('shows a whole value up to 400 characters', () => {
  expect([50, 900].map(length => widestValue(columns[1], [{ name: 'x'.repeat(length) }], 0))).toEqual([50, 400]);
});

it('looks at the first and the last of many rows, and at some between them', () => {
  const rows = Array.from({ length: 100_000 }, (_, i) => i);
  const sample = sampleRows(rows);
  expect(sample.length).toBeLessThan(300);
  expect([sample[0], sample[sample.length - 1]]).toEqual([0, 99_999]);
  expect(sample.some(i => i > 40_000 && i < 60_000)).toBe(true);
});

it('counts wide letters and escapes', () => {
  expect([textPlaces('abc'), textPlaces('漢字'), textPlaces('a\n')]).toEqual([3, 4, 3]);
});

it('names a row by the first column that has a name for it', () => {
  const sides: DataColumn<{ a?: string; b?: string }>[] = [{ title: 'A', main: true, value: row => row.a }, { title: 'B', main: true, value: row => row.b }];
  expect([{ a: 'x', b: 'y' }, { b: 'y' }, {}].map(row => nameColumn(sides, row).title)).toEqual(['A', 'B', 'A']);
  expect(nameColumn<Row>([columns[0], columns[4]], {}).title).toBe('Note');
});

it('finds where a row leads, and copies it with tabs between the cells', () => {
  const row = { at: [32, 16], name: 'two\tplaces', offset: 5 };
  expect(rowPlaces(columns, row)).toEqual(['0x20', '0x10']);
  expect(rowPlaces(columns, row, () => 16)).toEqual(['0x10', '0x20']);
  expect(rowFile(columns, row)).toBe('0x5');
  expect(rowFile(columns, { ...row, offset: '0xffff800000001000' })).toBeUndefined();
  expect(rowText(columns, row)).toBe('0x20 0x10\ttwo\\tplaces\t0x5\t\t');
});

it('explains the filter with values of the table', () => {
  expect(filterExamples(columns, [{ at: 0 }, { at: 0x401000, name: 'main' }]).map(([, text]) => text)).toEqual(['main', '0x401000', '4198400']);
  expect(filterExamples(columns, [])).toEqual([]);
  expect(filterExamples(columns, [{ name: '@8\t@' }, { name: 'q', note: 'noted' }, { name: ' inflate 1.3' }])).toEqual([['Text in any column', 'inflate']]);
  expect(filterExamples(columns, [{ name: '\t@8' }])).toEqual([['Text in any column', '@8']]);
});

it('says why a cell has no value in a copied row, and gives the reason its room', () => {
  const place = { title: 'Address', kind: 'address' as const, value: () => null, missing: ({ covered }: { covered?: string }) => covered && 'Covered by another segment' };
  expect(rowText([place], { covered: '0x500000' })).toBe('Covered by another segment');
  expect(rowText([place], {})).toBe('');
  expect([{ covered: '0x500000' }, {}].map(row => fitColumns([place], [row], [8], {})[0].least)).toEqual([23, 8]);
});
