import { expect, it } from 'vitest';
import { coveredHeight } from '../screens';

it('knows a keyboard from a zoomed page and from the bars of the browser', () => {
  expect(coveredHeight(740, { height: 440, scale: 1 })).toBe(300);
  expect(coveredHeight(740, { height: 684, scale: 1 })).toBe(0);
  expect(coveredHeight(740, { height: 370, scale: 2 })).toBe(0);
});
