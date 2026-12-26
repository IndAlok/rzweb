import { expect, it } from 'vitest';
import type { NamedCommand } from '../menus';
import type { RzFunction, RzString } from '@/types/rizin';
import { findCommandsNamed, foundIn, restOf, viewMatches, nearestFirst, withoutRepeats, type Lists } from '../offers';

const command = (menu: string, label: string): NamedCommand => ({ menu, label });
const commands = [command('File', 'Save project'), command('File', 'Save binary'), command('Export', 'Export v1'), command('View', 'Reset layout'),
  command('Theme', 'Nord'), command('Help', 'Keyboard shortcuts'), command('Tools', 'Settings')];
const named = (query: string) => findCommandsNamed(commands, query).map(({ label }) => label);

it('finds commands by their words, the start of a name first', () => {
  expect(named('save')).toEqual(['Save project', 'Save binary']);
  expect(named('binary save')).toEqual(['Save binary']);
  expect(named('shortcut')).toEqual(['Keyboard shortcuts']);
  const settings: NamedCommand[] = ['Shortcuts of a single letter', 'Shortcut'].map(label => ({ ...command('Settings, General', label), setting: true }));
  expect(findCommandsNamed([...settings, ...commands], 'shortcut').map(({ label }) => label)).toEqual(['Shortcut', 'Keyboard shortcuts', 'Shortcuts of a single letter']);
  expect(named('reset layout')).toEqual(['Reset layout']);
  expect(named('theme')).toEqual(['Nord']);
  expect(named('  ')).toEqual([]);
  expect(named('sv')).toEqual([]);
  expect(findCommandsNamed([command('File', 'Export v1'), command('File', 'Export')], 'export').map(({ label }) => label)).toEqual(['Export', 'Export v1']);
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

const fn = (name: string, offset: number) => ({ name, offset }) as RzFunction;
const lists: Lists = {
  functions: [fn('sym.tm_clones_register', 0x10), fn('main', 0x20)],
  strings: [{ string: 'tm_clones were here', vaddr: 0x30 } as RzString],
  places: [{ title: 'Flags', rows: [{ name: 'sym.main', at: 0x20 }, { name: 'obj.a_tm_clones', at: 0x40 }, { name: 'tm_clones', at: 0x50 }], name: row => (row as { name: string }).name, at: row => (row as { at: number }).at }],
};
const find = (text: string) => {
  const search = foundIn(lists, text);
  for (;;) {
    const step = search.next();
    if (step.done) return step.value;
  }
};

it('looks through every list, and strings only for more than two letters', () => {
  const found = find('tm_clones');
  expect(found.functions.map(({ name }) => name)).toEqual(['sym.tm_clones_register']);
  expect(found.strings).toHaveLength(1);
  expect(found.places).toEqual([{ title: 'Flags', rows: [{ name: 'tm_clones', address: 0x50 }, { name: 'obj.a_tm_clones', address: 0x40 }] }]);
  expect(find('tm').strings).toEqual([]);
  // the flag of a function that is listed already.
  expect(find('main').places[0].rows).toEqual([]);
});

it('puts the group with the nearest name first', () => {
  const group = (title: string, near: number) => ({ title, offers: [], near });
  expect(nearestFirst([group('Functions', 2), group('Flags', 0), group('Views', 1), group('Commands', 0), group('Strings', 3)]).map(({ title }) => title))
    .toEqual(['Flags', 'Commands', 'Views', 'Functions', 'Strings']);
});

it('says how many results are not shown', () => {
  expect(restOf(50)).toBeUndefined();
  expect(restOf(62)).toBe('12 more. Add a word to narrow them down.');
});
