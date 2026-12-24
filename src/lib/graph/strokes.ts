import type { GraphLayout } from './layout';

// what is drawn of the edges. those that share a line are drawn once.
export interface Strokes {
  // left, top, right, bottom and kind of each straight line.
  lines: Float64Array;
  // x, y and kind of each arrow.
  tips: Float64Array;
}

// kinds has one number for each edge.
export function strokesOf({ corners, starts }: Pick<GraphLayout, 'corners' | 'starts'>, kinds: ArrayLike<number>): Strokes {
  // kind, whether it is upright, the place across, and both ends.
  const all: [number, number, number, number, number][] = [];
  const tips = new Map<string, [number, number, number]>();
  for (let edge = 0; edge < kinds.length; edge++) {
    const kind = kinds[edge];
    for (let i = starts[edge] + 1; i < starts[edge + 1]; i++) {
      const [x1, y1, x2, y2] = corners.subarray(i * 2 - 2, i * 2 + 2);
      if (x1 === x2) all.push([kind, 1, x1, Math.min(y1, y2), Math.max(y1, y2)]);
      else all.push([kind, 0, y1, Math.min(x1, x2), Math.max(x1, x2)]);
    }
    const [x, y] = corners.subarray(starts[edge + 1] * 2 - 2, starts[edge + 1] * 2);
    tips.set([kind, x, y].join(), [x, y, kind]);
  }
  all.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  const merged: typeof all = [];
  for (const line of all) {
    const last = merged[merged.length - 1];
    if (last && last[0] === line[0] && last[1] === line[1] && last[2] === line[2] && line[3] <= last[4]) last[4] = Math.max(last[4], line[4]);
    else merged.push(line);
  }
  const lines = new Float64Array(merged.length * 5);
  merged.forEach(([kind, upright, across, from, to], i) => lines.set(upright ? [across, from, across, to, kind] : [from, across, to, across, kind], i * 5));
  return { lines, tips: Float64Array.from([...tips.values()].flat()) };
}
