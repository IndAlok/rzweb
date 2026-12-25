import { expect, it } from 'vitest';
import { stepCursor } from '../byteCursor';

// 3 rows of 16 bytes and a last row of 5.
const step = (key: string, at: number, file = false) => stepCursor(key, at, { size: 53, columns: 16, page: 2 }, file);

it.each([
  ['ArrowRight', 15, 16],
  ['ArrowRight', 52, 52],
  ['ArrowLeft', 16, 15],
  ['ArrowLeft', 0, 0],
  ['ArrowDown', 3, 19],
  ['ArrowDown', 40, 52],
  ['ArrowDown', 50, 50],
  ['ArrowUp', 19, 3],
  ['ArrowUp', 7, 7],
  ['PageDown', 3, 35],
  ['PageDown', 35, 51],
  ['PageUp', 35, 3],
  ['PageUp', 19, 3],
  ['Home', 19, 16],
  ['End', 19, 31],
  ['End', 49, 52],
])('%s moves from %i to %i', (key, from, to) => {
  expect(step(key, from)).toBe(to);
});

it('reaches both ends of the file with ctrl and leaves other keys alone', () => {
  expect(step('Home', 40, true)).toBe(0);
  expect(step('End', 3, true)).toBe(52);
  expect(step('ArrowDown', 3, true)).toBeNull();
  expect(step('Tab', 3)).toBeNull();
  expect(step('a', 3)).toBeNull();
});
