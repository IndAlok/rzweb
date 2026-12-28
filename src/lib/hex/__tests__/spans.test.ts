import { expect, test } from 'vitest';
import { spansIn, spansOf } from '../spans';

test('finds what reaches into a row, in any order it was given', () => {
  const spans = spansOf([{ from: 40, to: 44 }, { from: 0, to: 2 }, { from: 10, to: 35 }, { from: 16, to: 17 }]);
  const found = (from: number, to: number) => spansIn(spans, from, to).map(({ from: at }) => at);
  expect([found(0, 8), found(2, 10), found(8, 16), found(16, 24), found(32, 40), found(35, 40), found(43, 50), found(44, 50)])
    .toEqual([[0], [], [10], [10, 16], [10], [], [40], []]);
  expect(spansIn(spansOf([]), 0, 100)).toEqual([]);
});
