import { expect, test } from 'vitest';
import { at, inside, moveTo, rangeOf, selecting } from '../selection';

test('shift selects up to the cursor, and the next plain move ends it', () => {
  let selection = moveTo(at(10), 12, true);
  expect(rangeOf(selection)).toEqual({ from: 10, to: 13 });
  selection = moveTo(selection, 5, true);
  expect(rangeOf(selection)).toEqual({ from: 5, to: 11 });
  expect(moveTo(selection, 6)).toEqual(at(6));
});

test('a selection that was begun by its command stays without shift', () => {
  const begun = { cursor: 10, anchor: 10, held: true };
  expect(rangeOf(begun)).toEqual({ from: 10, to: 11 });
  const moved = moveTo(moveTo(begun, 20), 30);
  expect(rangeOf(moved)).toEqual({ from: 10, to: 31 });
  expect(moveTo(moved, 4, true)).toEqual({ cursor: 4, anchor: 10, held: true });
});

test('a range takes the cursor to one of its ends', () => {
  expect(selecting(4, 8)).toEqual({ cursor: 4, anchor: 7, held: false });
  expect(selecting(4, 8, 'end')).toEqual({ cursor: 7, anchor: 4, held: false });
  expect(rangeOf(selecting(4, 5))).toEqual({ from: 4, to: 5 });
});

test('a shorter file has no range that reaches behind its end', () => {
  const selection = selecting(4, 8);
  expect(inside(selection, 8)).toBe(selection);
  expect(inside(selection, 7)).toEqual(at(4));
  expect(inside(at(9), 4)).toEqual(at(3));
  expect(inside(at(9), 0)).toEqual(at(0));
});
