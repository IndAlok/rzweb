interface ByteRows {
  size: number;
  columns: number;
  // rows that one page key moves.
  page: number;
}

// where a key takes the cursor. null when it is not a movement.
export function stepCursor(key: string, at: number, { size, columns, page }: ByteRows, wholeFile = false): number | null {
  const last = size - 1;
  if (wholeFile) return key === 'Home' ? 0 : key === 'End' ? last : null;
  const column = at % columns;
  const row = at - column;
  const lastRow = last - (last % columns);
  const rows = (count: number) => Math.min(Math.max(0, Math.min(row + count * columns, lastRow)) + column, last);
  switch (key) {
    case 'ArrowLeft': return Math.max(at - 1, 0);
    case 'ArrowRight': return Math.min(at + 1, last);
    case 'ArrowUp': return rows(-1);
    case 'ArrowDown': return rows(1);
    case 'PageUp': return rows(-page);
    case 'PageDown': return rows(page);
    case 'Home': return row;
    case 'End': return Math.min(row + columns - 1, last);
    default: return null;
  }
}

// what to load around the bytes in view. it starts with a row.
export function bytesAround(from: number, to: number, size: number, columns: number) {
  const length = Math.min(Math.max(columns * 256, 8192), 65536);
  const start = Math.max(0, Math.min(Math.floor((from + to - length) / 2), size - length));
  const row = start - start % columns;
  return { start: row, length: Math.min(length + columns, size - row) };
}
