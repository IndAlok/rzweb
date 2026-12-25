import { expect, it } from 'vitest';
import { strokesOf } from '../strokes';

const route = (...edges: number[][]) => ({
  corners: Float64Array.from(edges.flat()),
  starts: Uint32Array.from(edges.reduce((all, edge) => [...all, all[all.length - 1] + edge.length / 2], [0])),
});

it('draws a line that several edges share once', () => {
  // both go down at x 10, the second one turns off to 40.
  const { lines, tips } = strokesOf(route([10, 0, 10, 100], [10, 0, 10, 50, 40, 50, 40, 100]), [0, 0]);
  expect(Array.from(lines)).toEqual([10, 50, 40, 50, 0, 10, 0, 10, 100, 0, 40, 50, 40, 100, 0]);
  expect(Array.from(tips)).toEqual([10, 100, 0, 40, 100, 0]);
});

it('keeps lines of different kinds and lines with a gap apart', () => {
  const { lines } = strokesOf(route([10, 0, 10, 40], [10, 60, 10, 100], [10, 0, 10, 100]), [0, 0, 1]);
  expect(Array.from(lines)).toEqual([10, 0, 10, 40, 0, 10, 60, 10, 100, 0, 10, 0, 10, 100, 1]);
});

it('takes one arrow for edges with the same end', () => {
  expect(strokesOf(route([0, 0, 0, 10], [20, 0, 20, 5, 0, 5, 0, 10]), [2, 2]).tips).toHaveLength(3);
});
