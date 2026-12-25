// browsers cut off an element that is higher. firefox does it first, at 17.8 million pixels.
const MOST_PIXELS = 8_000_000;
// rows below and above the visible ones, and how many of them the window moves by.
const AROUND = 4;
const STEP = 4;

// a scroll position that stays the same until other rows have to be drawn.
export const steady = (top: number, rowHeight: number) => top - top % (STEP * rowHeight);

export interface RowSpace {
  // the height of all rows, and how much of it the scrollbar gets.
  full: number;
  height: number;
  // pixels of the rows for each pixel of the scrollbar.
  scale: number;
}

export function rowSpace(count: number, rowHeight: number, view: number): RowSpace {
  const full = count * rowHeight;
  const height = Math.min(full, MOST_PIXELS);
  return { full, height, scale: height < full ? (full - view) / (height - view) : 1 };
}

// the rows to draw for a scroll position.
export function rowsAt(top: number, count: number, rowHeight: number, view: number) {
  const at = Math.floor(steady(top, rowHeight) / rowHeight);
  return { first: Math.max(0, at - AROUND), last: Math.min(count, at + Math.ceil(view / rowHeight) + STEP + AROUND) };
}

// where to scroll so that a row is in view. null when it is already.
export function topFor(index: number, top: number, rowHeight: number, view: number): number | null {
  const start = index * rowHeight;
  if (start < top) return start;
  return start + rowHeight > top + view ? start + rowHeight - view : null;
}
