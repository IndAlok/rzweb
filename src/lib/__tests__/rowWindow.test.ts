import { expect, it } from 'vitest';
import { rowSpace, rowsAt, steady, topFor } from '../rowWindow';

it.each([[40, 20, 700], [1000, 32, 333], [600_000, 20, 700], [600_000, 48, 844]])('draws every visible row of %i at any place', (count, rowHeight, view) => {
  const { full, height, scale } = rowSpace(count, rowHeight, view);
  expect(height).toBeLessThanOrEqual(8_000_000);
  // the scrollbar holds whole pixels.
  for (const part of [0, 0.001, 0.37, 0.5, 0.999, 1]) {
    const top = Math.round((height - view) * part) * scale;
    const { first, last } = rowsAt(Math.max(0, top), count, rowHeight, view);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first * rowHeight).toBeLessThanOrEqual(Math.max(0, top));
    expect(last === count || last * rowHeight >= top + view).toBe(true);
    expect(last - first).toBeLessThan(view / rowHeight + 24);
  }
  if (full > view) expect(rowsAt((height - view) * scale, count, rowHeight, view).last).toBe(count);
});

it('draws other rows only after every fourth one', () => {
  expect([0, 79, 80, 159].map(top => steady(top, 20))).toEqual([0, 0, 80, 80]);
});

it('scrolls only as far as a row needs', () => {
  expect(topFor(5, 0, 20, 200)).toBeNull();
  expect(topFor(10, 0, 20, 200)).toBe(20);
  expect(topFor(3, 100, 20, 200)).toBe(60);
});
