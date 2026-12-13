import { expect, it } from 'vitest';
import { typeReader } from '../../../../mcp/src/typeLayout';
import { namedType } from '../../../../mcp/src/typeWorkspace';

it.each([
  ['const struct point *', 'point'], ['struct Ring<int, 8> (*)[3]', 'Ring<int, 8>'], ['enum color const * const', 'color'], ['Pair<int [4]> [2][3]', 'Pair<int [4]>'],
  ['unsigned int [4]', 'unsigned int'], ['void *', undefined], ['int (*)(int)', undefined], ['Call<int (int)> *', 'Call<int (int)>'],
])('finds the type that %s is made of', (text, name) => {
  expect(namedType(text)).toBe(name);
});

it('finds the type in a text of any length', () => {
  for (const part of [' ', '*', '[1]', '<']) {
    const text = 'a' + part.repeat(100_000) + 'x';
    expect(namedType(text)).toBe(text);
  }
});

it('shows a variable of a type that is far larger than what was read', () => {
  const run = (command: string) => {
    if (command === 'iIj') return '{"bintype":"elf","bits":64}';
    if (command.startsWith('e ')) return 'x86\n64\nfalse\n';
    const [, report, level] = /^(tj|tsl) 'big(\d+)'$/.exec(command) ?? [];
    const size = 800_000 * 2 ** Number(level);
    if (report === 'tj') return JSON.stringify({ kind: 'struct', size });
    if (report === 'tsl' && level === '0') return '\tfirst: int [25000] (size = 800000)\n';
    if (report === 'tsl') return ['a', 'b'].map(name => `\t${name}: struct big${Number(level) - 1} (size = ${size / 2})\n`).join('');
    return command === "tj 'int'" ? '{"kind":"atomic","size":32}' : '';
  };
  expect(typeReader(run).variable('struct big28', new Uint8Array(65536))).toBeDefined();
});
