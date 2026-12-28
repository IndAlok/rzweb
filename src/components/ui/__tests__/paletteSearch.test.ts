import { expect, it } from 'vitest';
import { finding, isPlace, matches, MAX_RESULTS, nearness, type Names } from '../paletteSearch';

function find<T>(names: Names<T>, query: string): T[] {
  const work = finding(names, query);
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}
const named = (rows: { name: string; at: number | string }[]) => ({ rows, name: (row: (typeof rows)[number]) => row.name, at: (row: (typeof rows)[number]) => row.at });
const names = (query: string, list: string[]) => find(named(list.map((name, i) => ({ name, at: 0x401000 + i * 16 }))), query).map(row => row.name);

it('lists the name itself first, then the same name after a prefix, then beginnings and other matches', () => {
  expect(names('add', ['sym.address', 'loadd', 'do_add', 'sym.imp.add', 'add_item', 'sym.a_d_d', 'ADD', 'mul']))
    .toEqual(['ADD', 'sym.imp.add', 'add_item', 'sym.address', 'do_add', 'loadd', 'sym.a_d_d']);
});

it('tells a whole name from a beginning, a part and only the letters', () => {
  expect(['usage', 'Usage', 'sym.usage', 'obj.app.usage', 'usage_text', 'sym.usages', 'print_usage', 'misusages', 'us_a_g_e'].map(name => nearness('usage', name)))
    .toEqual([0, 0, 0, 0, 1, 1, 2, 2, 4]);
  expect([nearness('401', 'main', 0x401000), nearness('402', 'main', 0x401000)]).toEqual([2, 4]);
});

it('finds a row by its second name, as well as by its first', () => {
  const rows = [{ name: 'sym.a_groe', at: 1 }, { name: 'sym.gr____e', other: 'Größe', at: 2 }, { name: 'sym.', other: 'größe(int)', at: 3 }];
  const list = { ...named(rows), other: (row: (typeof rows)[number]) => row.other };
  expect(find(list, 'größe').map(row => row.at)).toEqual([2, 3]);
  expect(find(list, 'gr____e').map(row => row.at)).toEqual([2]);
  expect(find(list, 'groe').map(row => row.at)).toEqual([1]);
});

it('prefers whole matches when there are more hits than places, wherever they are in the list', () => {
  const list = Array.from({ length: 400 }, (_, i) => 'o_p_e_n' + i);
  list.push('open_last');
  const found = names('open', list);
  expect(found).toHaveLength(MAX_RESULTS);
  expect(found[0]).toBe('open_last');
});

it('stops now and then in a long list, and keeps what it read of it', () => {
  let read = 0;
  const rows = { rows: Array.from({ length: 5000 }, (_, i) => 'name' + i), name: (row: string) => { read++; return row; }, at: () => 16 };
  finding(rows, 'na').next();
  expect(read).toBeLessThan(2000);
  const steps = (query: string) => {
    const work = finding(rows, query);
    let count = 0;
    while (!work.next().done) count++;
    return count;
  };
  expect(steps('name4999')).toBeGreaterThan(6);
  expect(steps('name12')).toBeLessThan(6);
  expect(read).toBe(5000);
});

it('has every name once when two searches take turns in one list', () => {
  const rows = { rows: Array.from({ length: 5000 }, (_, i) => 'name' + i), name: (row: string) => row, at: () => 16 };
  const searches = [finding(rows, 'name1024'), finding(rows, 'name102')];
  const found: string[][] = [];
  while (found.length < 2) for (const search of searches) {
    const step = search.next();
    if (step.done && step.value) found.push(step.value);
  }
  for (const names of found) expect(new Set(names).size).toBe(names.length);
});

it('finds entries by a part of their address and leaves out entries without one', () => {
  expect(names('0x40102', ['one', 'two', 'three'])).toEqual(['three']);
  expect(names('401010', ['one', 'two', 'three'])).toEqual(['two']);
  const rows = named([{ name: 'lost', at: '18446744073709551615' }, { name: 'last', at: 16 }]);
  expect(find(rows, 'lost')).toEqual([]);
  expect(find(rows, 'last')).toEqual([rows.rows[1]]);
});

it.each([
  ['0x401136', true], ['401136', true], ['file:0x10', true], ['main+4', true], ['main - 0x10', true], ['0x401136+4', true],
  ['\uff10\uff58\uff14\uff10', true], ['main\uff0b\uff14', true],
  ['add', false], ['b64', false], ['main', false], ['main+', false], ['main+rax', false], ['file:main', false], ['-4', false], ['', false],
])('offers %s as a place first: %s', (text, first) => {
  expect(isPlace(text)).toBe(first);
});

it('matches a menu entry by its letters in order', () => {
  expect(matches('cgr', 'Call graph')).toBe(true);
  expect(matches('', 'Hex')).toBe(true);
  expect(matches('xeh', 'Hex')).toBe(false);
});
