// the cursor and the other end of a selection. it includes both ends.
export interface ByteSelection {
  cursor: number;
  anchor: number | null;
  // begun by its own command, so that it stays while the cursor moves without shift.
  held: boolean;
}

export const at = (cursor: number): ByteSelection => ({ cursor, anchor: null, held: false });

// a move takes one end along, or leaves a selection behind.
export function moveTo({ cursor, anchor, held }: ByteSelection, next: number, extend = false): ByteSelection {
  if (extend) return { cursor: next, anchor: anchor ?? cursor, held };
  return { cursor: next, anchor: held ? anchor : null, held };
}

// the first byte and the one behind the last.
export const rangeOf = ({ cursor, anchor }: ByteSelection) => ({ from: Math.min(cursor, anchor ?? cursor), to: Math.max(cursor, anchor ?? cursor) + 1 });

// the range with the cursor at its start or its end.
export const selecting = (from: number, to: number, end: 'start' | 'end' = 'start'): ByteSelection =>
  end === 'start' ? { cursor: from, anchor: to - 1, held: false } : { cursor: to - 1, anchor: from, held: false };

// what is left of it in a file of this size.
export function inside(selection: ByteSelection, size: number): ByteSelection {
  const { cursor, anchor } = selection;
  const last = Math.max(0, size - 1);
  if (cursor <= last && (anchor ?? 0) <= last) return selection;
  return at(Math.min(cursor, last));
}
