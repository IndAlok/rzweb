import { expect, test } from 'vitest';
import { FileBytes, type ByteSource } from '../../../../mcp/src/fileBytes';
import { spliced } from '../splice';

const image = FileBytes.of(Uint8Array.of(1, 2, 3, 4, 5));
const after = (...edit: [number, number, number, number[]]) => {
  const [offset, removed, size, pattern] = edit;
  return [...spliced(image, offset, removed, size, Uint8Array.from(pattern)).whole()];
};

test('puts a repeated pattern in the place of some bytes, and the rest moves', () => {
  expect(after(1, 0, 3, [0xaa, 0xbb])).toEqual([1, 0xaa, 0xbb, 0xaa, 2, 3, 4, 5]);
  expect(after(5, 0, 1, [9])).toEqual([1, 2, 3, 4, 5, 9]);
  expect(after(1, 2, 0, [])).toEqual([1, 4, 5]);
  expect(after(0, 5, 1, [9])).toEqual([9]);
  expect(after(1, 3, 3, [7, 8])).toEqual([1, 7, 8, 7, 5]);
  expect([...image.whole()]).toEqual([1, 2, 3, 4, 5]);
});

test('refuses what is outside of the file or leaves nothing of it', () => {
  for (const [offset, removed] of [[-1, 0], [6, 0], [4, 2], [0.5, 1], [NaN, 1]]) expect(() => after(offset, removed, 1, [0])).toThrow('out of range');
  expect(() => after(0, 0, 1, [])).toThrow('out of range');
  expect(() => after(0, 5, 0, [])).toThrow('at least one byte');
});

test('a tail of several megabytes keeps its order', () => {
  const data = Uint8Array.from({ length: (5 << 20) + 77 }, (_, i) => (i * 7 + (i >> 8)) & 255);
  const pattern = Uint8Array.from({ length: 1000 }, (_, i) => i & 255);
  const longer = spliced(FileBytes.of(data), 100, 0, 2_500_000, pattern).whole();
  const expected = Buffer.concat([data.subarray(0, 100), ...Array<Uint8Array>(2500).fill(pattern), data.subarray(100)]);
  expect(Buffer.compare(longer, expected)).toBe(0);
  const shorter = spliced(FileBytes.of(data), 100, 1_234_567, 0, pattern).whole();
  expect(Buffer.compare(shorter, Buffer.concat([data.subarray(0, 100), data.subarray(1_234_667)]))).toBe(0);
});

test('only what follows the place has to fit into memory', () => {
  const size = 6 * 2 ** 30;
  const large: ByteSource = { size, read: (at, target) => { target.fill((at / 2 ** 20) & 255); } };
  const file = new FileBytes(large);
  expect(() => spliced(file, 0, 0, 1, Uint8Array.of(1))).toThrow('100 MiB would have to move');
  const longer = spliced(file, size - 16, 0, 4, Uint8Array.of(1, 2));
  expect(longer.size).toBe(size + 4);
  expect([...longer.slice(size - 17, size - 11)]).toEqual([255, 1, 2, 1, 2, 255]);
  expect(() => spliced(file, 0, 101 * 2 ** 20, 101 * 2 ** 20, Uint8Array.of(1))).toThrow('100 MiB at once');
});
