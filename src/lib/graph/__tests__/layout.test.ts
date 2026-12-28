import { describe, expect, it } from 'vitest';
import { layoutGraph, type GraphShape } from '../layout';
import { boxOf, functionLike, problemsOf, randomNumbers, routeOf } from './checker';

const shape = (blocks: number, edges: [number, number, number?][], more: Partial<GraphShape> = {}): GraphShape => ({
  sizes: Array.from({ length: blocks }, () => [100, 40]).flat(), edges: edges.flatMap(([from, to, kind = 0]) => [from, to, kind]), entry: 0, ...more,
});
const drawn = (graph: GraphShape) => {
  const layout = layoutGraph(graph);
  expect(problemsOf(graph, layout)).toEqual([]);
  return { layout, box: (block: number) => boxOf(graph, layout, block), route: (edge: number) => routeOf(layout, edge) };
};
const beside = (route: [number, number][], { left, right }: { left: number; right: number }) => route.some(([x]) => x < left || x > right);
const middle = ({ left, right }: { left: number; right: number }) => (left + right) / 2;

describe('graph layout', () => {
  it('has nothing to draw for no blocks', () => {
    expect(layoutGraph({ sizes: [], edges: [] })).toMatchObject({ width: 0, height: 0 });
  });

  it('draws a single block and its loop beside it', () => {
    expect(drawn(shape(1, [])).layout).toMatchObject({ width: 100, height: 40 });
    const { box, route } = drawn(shape(1, [[0, 0]]));
    expect(beside(route(0), box(0))).toBe(true);
  });

  it('puts every block below all that lead to it', () => {
    const { box } = drawn(shape(6, [[0, 1], [0, 2], [1, 3], [2, 4], [4, 3], [3, 5]]));
    for (const [from, to] of [[0, 1], [0, 2], [1, 3], [2, 4], [4, 3], [3, 5]]) expect(box(to).top).toBeGreaterThan(box(from).bottom);
  });

  it('keeps the entry on top when a loop leads back to it', () => {
    const { box, route } = drawn(shape(3, [[0, 1], [1, 0], [1, 2]]));
    expect(box(0).top).toBeLessThan(box(1).top);
    expect(beside(route(1), box(1))).toBe(true);
  });

  it('draws one follower straight below, whatever their widths are', () => {
    const { box, route } = drawn(shape(3, [[0, 1], [1, 2]], { sizes: [100, 40, 300, 40, 60, 40] }));
    expect([middle(box(1)), middle(box(2))]).toEqual([middle(box(0)), middle(box(0))]);
    expect([route(0).length, route(1).length]).toEqual([2, 2]);
  });

  it('keeps a long edge straight beside what it passes', () => {
    const { route } = drawn(shape(7, [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [0, 6]]));
    const upright = route(6).filter(([x], i, all) => i && x === all[i - 1][0]);
    expect(new Set(upright.map(([x]) => x)).size).toBeLessThanOrEqual(3);
  });

  it('lets edges of one kind share the way to their target', () => {
    const { route } = drawn(shape(6, [[0, 1, 1], [1, 2, 1], [2, 3, 1], [3, 4, 1], [4, 5, 1], [0, 5], [1, 5], [2, 5]]));
    const ends = [5, 6, 7].map(edge => route(edge).slice(-2).map(([x]) => x));
    expect(ends[1]).toEqual(ends[0]);
    expect(ends[2]).toEqual(ends[0]);
  });

  it('draws both edges between two blocks', () => {
    const { route } = drawn(shape(2, [[0, 1, 0], [0, 1, 1], [0, 1, 1]]));
    expect(route(0)).not.toEqual(route(1));
  });

  it('puts a second entry above what it leads to and other parts beside', () => {
    const { box } = drawn(shape(7, [[0, 1], [1, 2], [2, 3], [4, 3], [5, 6]]));
    expect(box(4).top).toBe(box(2).top);
    expect(box(5).left).toBeGreaterThan(Math.max(box(3).right, box(4).right));
    expect(box(6).top).toBeGreaterThan(box(5).bottom);
  });

  it('goes on in the next layer when one gets too wide', () => {
    const arms = Array.from({ length: 60 }, (_, i): [number, number, number][] => [[0, i + 1, 2], [i + 1, 61, 0]]).flat();
    const { layout, box } = drawn(shape(62, arms, { wide: 1500 }));
    expect(layout.width).toBeLessThan(2500);
    expect(box(61).top).toBeGreaterThan(Math.max(...Array.from({ length: 60 }, (_, i) => box(i + 1).bottom)));
  });

  it('draws the same graph the same way every time', () => {
    expect(layoutGraph(functionLike(300, 5))).toEqual(layoutGraph(functionLike(300, 5)));
  });

  it('finds nothing wrong with any random graph', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const random = randomNumbers(seed);
      const blocks = 1 + Math.floor(random() * 50);
      const graph: GraphShape = {
        sizes: Array.from({ length: blocks }, () => [2 * Math.round(20 + random() * 200), Math.round(20 + random() * 300)]).flat(),
        edges: Array.from({ length: Math.floor(random() * blocks * 3) }, () => [random() * blocks, random() * blocks, random() * 3].map(Math.floor)).flat(),
        entry: random() < 0.5 ? 0 : undefined, wide: random() < 0.3 ? 900 : undefined,
      };
      expect([seed, problemsOf(graph, layoutGraph(graph))]).toEqual([seed, []]);
    }
    for (let seed = 1; seed <= 60; seed++) expect([seed, problemsOf(functionLike(seed * 3, seed), layoutGraph(functionLike(seed * 3, seed)))]).toEqual([seed, []]);
  });

  it('draws a function of 3,000 blocks', () => {
    const graph = functionLike(3000, 11);
    expect(problemsOf(graph, layoutGraph(graph))).toEqual([]);
  });
});
