export interface Span {
  from: number;
  to: number;
}

export interface Spans<T extends Span = Span> {
  // in the order of the file.
  all: readonly T[];
  longest: number;
}

export function spansOf<T extends Span>(spans: readonly T[]): Spans<T> {
  let longest = 0;
  for (const { from, to } of spans) longest = Math.max(longest, to - from);
  return { all: [...spans].sort((a, b) => a.from - b.from), longest };
}

// those that share a byte with the range.
export function spansIn<T extends Span>({ all, longest }: Spans<T>, from: number, to: number): T[] {
  let [low, high] = [0, all.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (all[middle].from + longest <= from) low = middle + 1; else high = middle;
  }
  const found: T[] = [];
  for (; low < all.length && all[low].from < to; low++) if (all[low].to > from) found.push(all[low]);
  return found;
}
