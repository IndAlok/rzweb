import { expect, it } from 'vitest';
import { sameNames, tabTitle } from '../tabNames';

const file = (id: string, name: string, artifactHash: string, loadBase?: string) => ({ id, name, artifactHash, loadBase });

it('tells open files with the same name apart by base or content', () => {
  const raw = { ...file('b', 'sample.bin', 'aa11'), target: { arch: 'x86', bits: 64, bigEndian: false, base: '0xffff800000001000' } };
  expect([...sameNames([file('a', 'sample.bin', 'aa11'), raw, file('c', 'other', 'cc33')])]).toEqual([['a', 'own base'], ['b', '0xffff800000001000']]);
  expect([...sameNames([file('a', 'x', '0123456789'), file('b', 'x', 'abcdef0123'), file('c', 'x', '0123456789', '0x5000')]).values()])
    .toEqual(['01234567', 'abcdef01', '0x5000']);
  expect([...sameNames([file('a', 'x', 'aa11'), file('b', 'x', 'aa11')]).values()]).toEqual([]);
  expect(tabTitle(raw, 'sample.bin (2)').split('\n')[0]).toBe('sample.bin (2)');
  expect(tabTitle(raw)).toBe('sample.bin\nSHA-256 aa11\nx86, 64-bit, little endian @ 0xffff800000001000');
});
