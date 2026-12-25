import { expect, test } from 'vitest';
import { MOST, placeAfter, placeFor, scrollSpace, type Place, type Space } from '../longScroll';

const view = 700;
const top: Place = { top: 0, base: 0, scrolled: 0 };

// like a browser, which keeps the position inside of its box.
const scroll = (space: Space, last: Place, by: number, wheel = false) =>
  placeAfter(space, last, Math.max(0, Math.min(space.height - space.view, last.scrolled + by)), wheel);

test('a list that a browser can lay out scrolls as it is', () => {
  const space = scrollSpace(MOST, view);
  expect(space).toEqual({ full: MOST, view, height: MOST, parts: 1 });
  expect(scroll(space, top, 123456)).toEqual({ top: 123456, base: 0, scrolled: 123456 });
  expect(placeFor(space, 1e12)).toEqual({ top: MOST - view, base: 0, scrolled: MOST - view });
  expect(placeFor(scrollSpace(300, view), 50).top).toBe(0);
});

// 4 mib to 1 tib in rows of 16 bytes, and lengths that leave little for the last part.
const lists = [MOST + 1, MOST + 5000, 5_242_880, 40_000 * 317 + view, 40_000 * 317 + view + 3, 5_368_709_120, 1_374_389_534_720];

test('small steps move the rows as far as the box, through every part and to both ends', () => {
  const [step, steps] = [97, 1000];
  for (const full of lists) {
    const space = scrollSpace(full, view);
    const within = (top: number) => Math.max(0, Math.min(full - view, top));
    for (const start of [0, 39_000, full / 3, full / 2 - 17, full - 90_000, full - view - 41_000]) {
      for (const by of [step, -step]) {
        let place = placeFor(space, start);
        const wrong: string[] = [];
        for (let i = 0; i < steps; i++) {
          const next = scroll(space, place, by);
          // the box can end just before a part does. the next step goes on from there.
          if (Math.abs(next.top - within(place.top + by)) >= step) wrong.push(`${place.top} to ${next.top}`);
          if (next.scrolled < 0 || next.scrolled > space.height - view) wrong.push('outside at ' + next.top);
          if (next.top === place.top && next.top !== within(next.top + by)) wrong.push('stuck at ' + next.top);
          place = next;
        }
        expect(wrong).toEqual([]);
        expect(Math.abs(place.top - within(within(start) + by * steps))).toBeLessThan(step * 4);
      }
    }
  }
});

test('the scrollbar reaches both ends and everything between in proportion', () => {
  for (const full of lists) {
    const space = scrollSpace(full, view);
    const room = space.height - view;
    expect(placeAfter(space, { ...top, scrolled: room }, 0).top).toBe(0);
    expect(placeAfter(space, top, room).top).toBe(full - view);
    for (const share of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const place = placeAfter(space, top, share * room);
      expect(Math.abs(place.top - share * (full - view))).toBeLessThanOrEqual(40_001);
      expect(place.top).toBe(place.base + place.scrolled);
    }
    // the bar is where it belongs after a jump to a place.
    expect(Math.abs(placeFor(space, full / 2).scrolled - room / 2)).toBeLessThanOrEqual(40_001);
  }
});

test('a wheel that turns faster than the view is high does not jump', () => {
  const space = scrollSpace(5_368_709_120, view);
  const place = placeFor(space, 1_000_000_000 + 20_000);
  expect(scroll(space, place, 2000, true).top).toBe(place.top + 2000);
  expect(Math.abs(scroll(space, place, 2000).top - place.top)).toBeGreaterThan(100_000);
});
