import { expect, it } from 'vitest';
import { isLibrary } from '@/lib/utils/format';
import type { RzFunction } from '@/types/rizin';
import { besideFunction, functionRows, nameTone } from '../functionRows';

const fn = (offset: number | string, name: string, size: number, indegree?: number) => ({ offset, name, size, indegree }) as unknown as RzFunction;
const all = [fn(0x3000, 'main', 40, 1), fn(0x1000, 'sym.imp.puts', 6, 9), fn('18446744073709551000', 'high', 10), fn(0x2000, 'entry0', 90)];
const names = (rows: RzFunction[]) => rows.map(({ name }) => name);

it('orders the functions and keeps the list of the project as it is', () => {
  expect(names(functionRows(all, '', 'address'))).toEqual(['sym.imp.puts', 'entry0', 'main', 'high']);
  expect(names(functionRows(all, '', 'name'))).toEqual(['entry0', 'high', 'main', 'sym.imp.puts']);
  expect(names(functionRows(all, '', 'size'))).toEqual(['entry0', 'main', 'high', 'sym.imp.puts']);
  expect(names(functionRows(all, '', 'callers'))).toEqual(['sym.imp.puts', 'main', 'high', 'entry0']);
  expect(names(all)).toEqual(['main', 'sym.imp.puts', 'high', 'entry0']);
});

it('finds functions by a part of the name or address', () => {
  expect(names(functionRows(all, ' MAIN ', 'address'))).toEqual(['main']);
  expect(names(functionRows(all, '0x20', 'address'))).toEqual(['entry0']);
  expect(functionRows([{ offset: 1 } as unknown as RzFunction], '', 'address')).toEqual([]);
});

it('goes to the function before and after an address', () => {
  expect(besideFunction(all, 0x2004, 1)?.name).toBe('main');
  expect(besideFunction(all, 0x2004, -1)?.name).toBe('entry0');
  expect(besideFunction(all, 0x2000, -1)?.name).toBe('sym.imp.puts');
  expect(besideFunction(all, 0x3000, 1)?.name).toBe('high');
  expect([besideFunction(all, 0x1000, -1), besideFunction(all, '18446744073709551000', 1), besideFunction([], 1, 1)]).toEqual([undefined, undefined, undefined]);
});

it('knows library functions by their name', () => {
  expect([isLibrary('sym.imp.puts'), isLibrary('imp.puts'), isLibrary('sym.impossible')]).toEqual([true, true, false]);
});

it('colours a name by what it stands for', () => {
  expect(['sym.imp.puts', 'dbg.main', 'entry0', 'main', 'str.Usage', 'obj.table', 'section..text', 'constructor', 'mainly', ''].map(name => nameTone(name)))
    .toEqual(['text-lib', 'text-func', 'text-func', 'text-func', 'text-text', 'text-data', undefined, undefined, undefined, undefined]);
});
