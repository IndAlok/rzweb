import { expect, it } from 'vitest';
import { namedText, reasonOf } from '../reasons';

it('says why rizin refused without the name of its part', () => {
  for (const [told, shown] of [
    ['core: another function is named sym._init', 'Another function is already named sym._init. Choose another name.'],
    ['Rizin does not take "true" for cfg.bigendian. core: cannot change to big endian', 'Rizin does not take "true" for cfg.bigendian. Cannot change to big endian'],
    ['Command failed: config: no such key', 'Command failed: no such key'],
    ['main.c: 3: unexpected token', 'main.c: 3: unexpected token'],
    ['Section core: is damaged', 'Section core: is damaged'],
  ]) expect(reasonOf(new Error(told))).toBe(shown);
  expect(() => namedText('  ')).toThrow('Enter a name.');
  expect(namedText(' שלום ')).toBe('שלום');
});
