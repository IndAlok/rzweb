import { expect, it } from 'vitest';
import type { NamedCommand } from '../menus';
import { findCommandsNamed, restOf, viewMatches, withoutRepeats } from '../offers';

const command = (menu: string, label: string): NamedCommand => ({ menu, label });
const commands = [command('File', 'Save project'), command('File', 'Save binary'), command('Export', 'Export v1'), command('View', 'Reset layout'),
  command('Theme', 'Nord'), command('Help', 'Keyboard shortcuts'), command('Tools', 'Settings')];
const named = (query: string) => findCommandsNamed(commands, query).map(({ label }) => label);

it('finds commands by their words, the start of a name first', () => {
  expect(named('save')).toEqual(['Save project', 'Save binary']);
  expect(named('binary save')).toEqual(['Save binary']);
  expect(named('shortcut')).toEqual(['Keyboard shortcuts']);
  expect(named('reset layout')).toEqual(['Reset layout']);
  expect(named('theme')).toEqual(['Nord']);
  expect(named('  ')).toEqual([]);
  expect(named('sv')).toEqual([]);
  expect(findCommandsNamed(Array.from({ length: 30 }, (_, i) => command('Theme', 'dark ' + i)), 'dark')).toHaveLength(8);
});

it('finds a view by its other name as well', () => {
  const view = { title: 'Disasm', alias: 'Disassembly' };
  expect([viewMatches('dis', view), viewMatches('assembly', view), viewMatches('hex', view), viewMatches('x', { title: 'Hex' })]).toEqual([true, true, false, true]);
});

it('leaves out flags of places that are listed already', () => {
  const groups = [
    { title: 'Imports', rows: [{ name: 'puts', address: 0x1030 }] },
    { title: 'Flags', rows: [{ name: 'sym.imp.puts', address: 0x1030 }, { name: 'sym.main', address: 0x1100 }, { name: 'loc.other', address: 0x1100 }, { name: 'str.hi', address: 0x2000 }] },
  ];
  expect(withoutRepeats(groups, [{ name: 'main', address: 0x1100 }], 20)).toEqual([
    { title: 'Imports', rows: [{ name: 'puts', address: 0x1030 }] },
    { title: 'Flags', rows: [{ name: 'loc.other', address: 0x1100 }, { name: 'str.hi', address: 0x2000 }] },
  ]);
  expect(withoutRepeats([{ title: 'Exports', rows: [{ name: 'a', address: 1 }, { name: 'b', address: 2 }] }], [], 1)[0].rows).toHaveLength(1);
});

it('says how many results are not shown', () => {
  expect(restOf(50)).toBeUndefined();
  expect(restOf(62)).toBe('12 more. Add a word to narrow them down.');
});
