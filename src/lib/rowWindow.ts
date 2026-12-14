// firefox cuts elements off at 17.8 million pixels, before other browsers.
const MOST_PIXELS = 8_000_000;
// overscan rows, and the window's step.
const AROUND = 4;
const STEP = 4;

export const steady = (top: number, rowHeight: number) => top - top % (STEP * rowHeight);

export interface RowSpace {
  full: number;
  height: number;
  scale: number;
}

export function rowSpace(count: number, rowHeight: number, view: number): RowSpace {
  const full = count * rowHeight;
  const height = Math.min(full, MOST_PIXELS);
  return { full, height, scale: height < full ? (full - view) / (height - view) : 1 };
}

export function rowsAt(top: number, count: number, rowHeight: number, view: number) {
  const at = Math.floor(steady(top, rowHeight) / rowHeight);
  return { first: Math.max(0, at - AROUND), last: Math.min(count, at + Math.ceil(view / rowHeight) + STEP + AROUND) };
}

export function topFor(index: number, top: number, rowHeight: number, view: number): number | null {
  const start = index * rowHeight;
  if (start < top) return start;
  return start + rowHeight > top + view ? start + rowHeight - view : null;
}
