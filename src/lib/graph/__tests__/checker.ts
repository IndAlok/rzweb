import type { GraphLayout, GraphShape } from '../layout';

type Box = { left: number; top: number; right: number; bottom: number };

// blocks are looked up by the bands of the picture that they are in.
const BAND = 200;

export const boxOf = ({ sizes }: GraphShape, { places }: GraphLayout, block: number): Box => ({
  left: places[block * 2], top: places[block * 2 + 1], right: places[block * 2] + sizes[block * 2], bottom: places[block * 2 + 1] + sizes[block * 2 + 1],
});

export const routeOf = ({ corners, starts }: GraphLayout, edge: number): [number, number][] =>
  Array.from({ length: starts[edge + 1] - starts[edge] }, (_, i) => [corners[(starts[edge] + i) * 2], corners[(starts[edge] + i) * 2 + 1]]);

// what is wrong with a picture, read from the picture alone.
export function problemsOf(shape: GraphShape, layout: GraphLayout): string[] {
  const found: string[] = [];
  const boxes = Array.from({ length: shape.sizes.length / 2 }, (_, i) => boxOf(shape, layout, i));
  if (![...layout.places, ...layout.corners].every(Number.isInteger)) found.push('something is between two pixels');
  boxes.forEach((box, i) => {
    if (box.left < 0 || box.top < 0 || box.right > layout.width || box.bottom > layout.height) found.push(`block ${i} is outside`);
  });
  const byTop = boxes.map((box, i) => ({ ...box, i })).sort((a, b) => a.top - b.top);
  byTop.forEach((a, n) => {
    for (let m = n + 1; m < byTop.length && byTop[m].top < a.bottom; m++)
      if (byTop[m].left < a.right && a.left < byTop[m].right) found.push(`blocks ${a.i} and ${byTop[m].i} overlap`);
  });
  const bands: Set<number>[] = Array.from({ length: Math.floor(layout.height / BAND) + 1 }, () => new Set());
  boxes.forEach((box, i) => {
    for (let band = Math.floor(box.top / BAND); band <= Math.floor(box.bottom / BAND); band++) bands[band]?.add(i);
  });
  for (let edge = 0; edge < shape.edges.length / 3; edge++) {
    const route = routeOf(layout, edge);
    const from = boxes[shape.edges[edge * 3]];
    const to = boxes[shape.edges[edge * 3 + 1]];
    const [first, last] = [route[0], route[route.length - 1]];
    if (first[1] !== from.bottom || first[0] <= from.left || first[0] >= from.right) found.push(`edge ${edge} does not leave its block`);
    if (last[1] !== to.top || last[0] <= to.left || last[0] >= to.right) found.push(`edge ${edge} does not reach its block`);
    if (route[1][1] <= first[1] || route[route.length - 2][1] >= last[1]) found.push(`edge ${edge} does not run down at both ends`);
    for (let i = 1; i < route.length; i++) {
      const [[x1, y1], [x2, y2]] = [route[i - 1], route[i]];
      if (x1 !== x2 && y1 !== y2) found.push(`edge ${edge} is slanted`);
      const line = { left: Math.min(x1, x2), right: Math.max(x1, x2), top: Math.min(y1, y2), bottom: Math.max(y1, y2) };
      if (line.left < 0 || line.top < 0 || line.right > layout.width || line.bottom > layout.height) found.push(`edge ${edge} is outside`);
      for (let band = Math.floor(line.top / BAND); band <= Math.floor(line.bottom / BAND); band++) for (const block of bands[band] ?? []) {
        const box = boxes[block];
        if (box.top < line.bottom && box.bottom > line.top && box.left < line.right + 1 && box.right > line.left - 1) found.push(`edge ${edge} runs through block ${block}`);
      }
    }
  }
  return found;
}

export function randomNumbers(seed: number) {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

// mostly the next block, some jumps ahead, loops, a common way out and a few switches.
export function functionLike(count: number, seed: number): GraphShape {
  const random = randomNumbers(seed);
  const sizes: number[] = [];
  const edges: number[] = [];
  const near = (from: number, far: number) => Math.max(0, Math.min(count - 1, from + 1 + Math.floor(random() * far)));
  for (let i = 0; i < count; i++) sizes.push(2 * Math.round(60 + random() * 120), 19 + 17 * Math.ceil(random() ** 3 * 30));
  for (let i = 0; i < count - 1; i++) {
    const kind = random();
    if (kind < 0.01) for (let arm = 0; arm < 12; arm++) edges.push(i, near(i, 60), 2);
    else edges.push(i, i + 1, 1);
    if (kind > 0.9) edges.push(i, count - 1, 0);
    else if (kind > 0.8) edges.push(i, Math.max(0, i - Math.floor(random() * 40)), 0);
    else if (kind > 0.3) edges.push(i, near(i, kind > 0.7 ? count / 4 : 5), 0);
  }
  return { sizes, edges, entry: 0 };
}
