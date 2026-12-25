import { expect, it } from 'vitest';
import { fitTabs } from '../fitTabs';

it('shows the tabs that fit and always the current one', () => {
  const widths = [50, 50, 60, 40, 80];
  expect(fitTabs(widths, 280, 30, 0)).toEqual([0, 1, 2, 3, 4]);
  expect(fitTabs(widths, 279, 30, 0)).toEqual([0, 1, 2, 3]);
  expect(fitTabs(widths, 200, 30, 0)).toEqual([0, 1, 2]);
  expect(fitTabs(widths, 200, 30, 4)).toEqual([0, 4]);
  expect(fitTabs(widths, 230, 30, 3)).toEqual([0, 1, 2, 3]);
  expect(fitTabs(widths, 200, 30, 2)).toEqual([0, 1, 2]);
  // no room at all still shows where the page is.
  expect(fitTabs(widths, 10, 30, 3)).toEqual([3]);
  expect(fitTabs(widths, 100, 30, -1)).toEqual([0]);
  expect(fitTabs([], 100, 30, -1)).toEqual([]);
});
