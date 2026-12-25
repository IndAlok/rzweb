import type { Work } from '@/lib/idle';
import type { Address } from '@/lib/rizin/analysisModel';
import type { DataMark } from '../../../mcp/src/dataMarks';
import { spansIn, spansOf, type Span, type Spans } from './spans';

export interface ByteMark extends Span {
  kind: 'data' | 'text' | 'record' | 'bookmark';
  // of a record, its format.
  name?: string;
}

const kinds = { Cd: 'data', Cs: 'text', Cf: 'record' } as const;

// what the listing shows as data, and the bookmarks, by their bytes in the file.
export function* byteMarks(marks: readonly DataMark[], bookmarks: readonly { address: Address }[], offsetOf: (address: Address) => number | null): Work<Spans<ByteMark>> {
  const found: ByteMark[] = [];
  const add = (address: Address, size: number, kind: ByteMark['kind'], name?: string) => {
    const from = offsetOf(address);
    if (from !== null) found.push({ from, to: from + size, kind, name });
  };
  for (let i = 0; i < marks.length; i++) {
    const { offset, size, type, name } = marks[i];
    add(offset, size, kinds[type], type === 'Cf' ? name : undefined);
    // the page gets a turn between so many.
    if (i % 512 === 511) yield;
  }
  for (const { address } of bookmarks) add(address, 1, 'bookmark');
  return spansOf(found);
}

// a table of a thousand numbers is not what a finger means.
const UNIT = 128;

// what a finger that rests on a byte takes: the marked bytes around it, or else its four.
export function unitAt(marks: Spans<ByteMark>, offset: number, size: number): Span {
  const mark = spansIn(marks, offset, offset + 1).find(({ from, to }) => to - from > 1 && to - from <= UNIT);
  const from = mark?.from ?? offset - offset % 4;
  return { from, to: Math.min(mark?.to ?? from + 4, size) };
}
