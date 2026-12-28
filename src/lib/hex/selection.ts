export interface ByteSelection {
  cursor: number;
  anchor: number | null;
  held: boolean;
}

export const at = (cursor: number): ByteSelection => ({ cursor, anchor: null, held: false });

export function moveTo({ cursor, anchor, held }: ByteSelection, next: number, extend = false): ByteSelection {
  if (extend) return { cursor: next, anchor: anchor ?? cursor, held };
  return { cursor: next, anchor: held ? anchor : null, held };
}

export const rangeOf = ({ cursor, anchor }: ByteSelection) => ({ from: Math.min(cursor, anchor ?? cursor), to: Math.max(cursor, anchor ?? cursor) + 1 });

export const selecting = (from: number, to: number, end: 'start' | 'end' = 'start'): ByteSelection =>
  end === 'start' ? { cursor: from, anchor: to - 1, held: false } : { cursor: to - 1, anchor: from, held: false };

export function inside(selection: ByteSelection, size: number): ByteSelection {
  const { cursor, anchor } = selection;
  const last = Math.max(0, size - 1);
  if (cursor <= last && (anchor ?? 0) <= last) return selection;
  return at(Math.min(cursor, last));
}
