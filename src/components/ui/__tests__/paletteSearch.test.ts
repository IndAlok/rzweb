import { expect, it } from 'vitest';
import { find, isPlace, matches, MAX_RESULTS, searchable } from '../paletteSearch';

const names = (query: string, list: string[]) =>
  find(searchable(list.map((name, i) => ({ name, at: 0x401000 + i * 16 })), row => row.name, row => row.at), query)
    .items.map(row => row.name);

it('lists the name itself first, then the same name after a prefix, then other matches', () => {
  expect(names('add', ['sym.address', 'loadd', 'sym.imp.add', 'add_item', 'sym.a_d_d', 'ADD', 'mul']))
    .toEqual(['ADD', 'sym.imp.add', 'add_item', 'sym.address', 'loadd', 'sym.a_d_d']);
});

it('prefers whole matches when there are more hits than places, wherever they are in the list', () => {
  const list = Array.from({ length: 400 }, (_, i) => 'o_p_e_n' + i);
  list.push('open_last');
  const found = names('open', list);
  expect(found).toHaveLength(MAX_RESULTS);
  expect(found[0]).toBe('open_last');
});

it('finds entries by a part of their address and leaves out entries without one', () => {
  expect(names('0x40102', ['one', 'two', 'three'])).toEqual(['three']);
  expect(names('401010', ['one', 'two', 'three'])).toEqual(['two']);
  const rows = searchable([{ name: 'lost', at: '18446744073709551615' }], row => row.name, row => row.at);
  expect(find(rows, 'lost').items).toEqual([]);
});

it.each([
  ['0x401136', true], ['401136', true], ['file:0x10', true], ['main+4', true], ['main - 0x10', true], ['0x401136+4', true],
  ['add', false], ['b64', false], ['main', false], ['main+', false], ['main+rax', false], ['file:main', false], ['-4', false], ['', false],
])('offers %s as a place first: %s', (text, first) => {
  expect(isPlace(text)).toBe(first);
});

it('matches a menu entry by its letters in order', () => {
  expect(matches('cgr', 'Call Graph')).toBe(true);
  expect(matches('', 'Hex')).toBe(true);
  expect(matches('xeh', 'Hex')).toBe(false);
});
