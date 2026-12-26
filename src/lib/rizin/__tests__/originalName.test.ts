import { expect, it } from 'vitest';
import { originalName, readOriginals } from '../../../../mcp/src/originalName';

it('tells the name in the file where rizin has left out signs of it', () => {
  const names: [string, string][] = [
    ['sym.', '計算'], ['sym._0x114e', '計算二'], ['sym.gr____e', 'größe'], ['dbg.gr____e', 'größe'], ['sym.__init', '__init__'],
    ['method.Foo.bar_int__char_const', 'Foo::bar(int, char const*)'], ['sym.imp.operator_new_unsigned_long', 'imp.operator new(unsigned long)'],
  ];
  expect(names.map(([name, real]) => originalName(name, real, 0x114e))).toEqual([
    '計算', '計算二', 'größe', 'größe', '__init__', 'Foo::bar(int, char const*)', 'operator new(unsigned long)']);
});

it('says nothing where the name has all signs or belongs to something else', () => {
  const names: [string, string][] = [
    ['sym._init', '_init'], ['sym.imp.printf', 'printf'], ['main', 'main'], ['sym.twice_0x114e', 'twice'], ['sym.imp.std::__throw_bad_alloc', 'imp.std::__throw_bad_alloc()'],
    ['entry0', '_start'], ['sym._0x2000', 'zwei'], ['compute', '計算'], ['sym.', ''], ['sym.', 'imp.'],
  ];
  expect(names.map(([name, real]) => originalName(name, real, 0x114e))).toEqual(names.map(() => undefined));
});

it('reads only the flags of symbols, and only when a function can have lost signs', () => {
  const asked: string[] = [];
  const rows = {
    fslj: [{ name: 'strings' }, { name: 'symbols' }],
    'flj @F:symbols': [{ offset: 0x10, name: 'main', realname: 'main' }, { offset: 0x10, name: 'sym.', realname: '計算' }, { offset: 0x20, name: 'sym._0x20', realname: '中'.repeat(5000) },
      { offset: '18446744073709547520', name: 'sym.a_b', realname: 'a b' }, { offset: 0x30, name: 'obj.a_b', realname: 'a b' }],
  };
  const read = (command: string) => { asked.push(command); return rows[command as keyof typeof rows]; };
  expect(readOriginals([{ name: 'main', offset: 0x10 }, { offset: 0x20 }], read).size).toBe(0);
  expect(asked).toEqual([]);
  const found = readOriginals([{ name: 'sym.', offset: 0x10 }, { name: 'sym._0x20', offset: 0x20 }, { name: 'sym.a_b', offset: '18446744073709547520' }], read);
  expect(asked).toEqual(['fslj', 'flj @F:symbols']);
  expect([...found].map(([at, name]) => [at, name.length > 100 ? name.length : name])).toEqual([[0x10, '計算'], [0x20, 1025], ['18446744073709547520', 'a b']]);
});
