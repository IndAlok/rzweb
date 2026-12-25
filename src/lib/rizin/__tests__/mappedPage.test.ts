import { expect, it } from 'vitest';
import { address64, compareAddresses, mappedPage } from '../mappedPage';

it('keeps uint64 boundaries and rejects rounded or malformed locations', () => {
  expect(address64('18446744073709551615')).toBe('0xffffffffffffffff');
  for (const bad of ['18446744073709551616', '-1', '0x1 ', '1.2', 2 ** 53, NaN]) {
    expect(address64(bad)).toBeNull();
  }
  // as an input method for chinese or japanese writes them.
  expect(['\uff10\uff58\uff14\uff10\uff11\uff21', '\uff11\uff16'].map(address64)).toEqual(['0x401a', '0x10']);
  expect(compareAddresses('0x20000000000001', '9007199254740992')).toBe(1);
  expect(compareAddresses('0x0', '0')).toBe(0);
});

const map = { from: '0x20000000000000', to: '0x20000000000101', name: 'fmap.data', perm: 'r--', delta: 10 };

it('pages through a wide data map up to its exclusive end', () => {
  const read = (cmd: string) => {
    if (cmd === 'omlj') return JSON.stringify([map]);
    if (cmd === 'olj') return '[]';
    if (cmd === 'pxj 128 @e:diff.from=0,diff.to=0 @ 0x20000000000080') return JSON.stringify(Array(128).fill(123));
    if (cmd === 'pxj 1 @e:diff.from=0,diff.to=0 @ 0x20000000000100') return '[0]';
    throw Error(cmd);
  };
  const page = mappedPage('0x20000000000080', read);
  expect(page.previous).toBe(map.from);
  expect(page.fileOffset).toBe('0x8a');
  const end = mappedPage(page.next!, read);
  expect(end.next).toBeNull();
  expect(end.previous).toBe(page.address);
  expect(() => mappedPage(map.to, read)).toThrow('No mapping');
});

it('reads each part of nested maps from the topmost one', () => {
  // the maps and bytes of native `om 3 0x1000 0x20 0; om 3 0x1008 4 0x20; om 3 0x100a 1 0x30` on a file of 0..63.
  const rows = [[0, 0, 64], [0, 0x1000, 0x1020], [0x20, 0x1008, 0x100c], [0x30, 0x100a, 0x100b]]
    .map(([delta, from, to]) => ({ fd: 3, delta, from, to, perm: 'r--', name: '' }));
  const sizes: number[] = [];
  const read = (cmd: string) => {
    if (cmd === 'omlj') return JSON.stringify(rows);
    if (cmd === 'olj') return '[]';
    sizes.push(Number(cmd.split(' ')[1]));
    return JSON.stringify(Array(sizes[sizes.length - 1]).fill(0));
  };
  const offsets = [];
  for (let at: string | null = '0x1000'; at;) {
    const page = mappedPage(at, read);
    offsets.push(page.fileOffset);
    at = page.next;
  }
  expect(sizes).toEqual([8, 2, 1, 1, 20]);
  expect(offsets).toEqual(['0x0', '0x20', '0x30', '0x23', '0xc']);
  expect(mappedPage('0x100b', read).previous).toBeNull();
});

it('rejects unreadable and incomplete pages', () => {
  expect(() => mappedPage(map.from, () => JSON.stringify([{ ...map, perm: '---' }]))).toThrow('not readable');
  expect(() => mappedPage(map.from, (cmd) => (cmd === 'omlj' ? JSON.stringify([map]) : '[]'))).toThrow(
    'Incomplete',
  );
});
