import type { Work } from '@/lib/idle';
import type { Address } from '@/lib/rizin/analysisModel';
import type { DataMark } from '../../../mcp/src/dataMarks';
import { spansIn, spansOf, type Span, type Spans } from './spans';

export interface ByteMark extends Span {
  kind: 'data' | 'text' | 'record' | 'bookmark';
  name?: string;
}

const kinds = { Cd: 'data', Cs: 'text', Cf: 'record' } as const;

export function* byteMarks(marks: readonly DataMark[], bookmarks: readonly { address: Address }[], offsetOf: (address: Address) => number | null): Work<Spans<ByteMark>> {
  const found: ByteMark[] = [];
  const add = (address: Address, size: number, kind: ByteMark['kind'], name?: string) => {
    const from = offsetOf(address);
    if (from !== null) found.push({ from, to: from + size, kind, name });
  };
  for (let i = 0; i < marks.length; i++) {
    const { offset, size, type, name } = marks[i];
    add(offset, size, kinds[type], type === 'Cf' ? name : undefined);
    if (i % 512 === 511) yield;
  }
  for (const { address } of bookmarks) add(address, 1, 'bookmark');
  return spansOf(found);
}

const UNIT = 128;

// long press selects the mark around the byte, else its aligned four.
export function unitAt(marks: Spans<ByteMark>, offset: number, size: number): Span {
  const mark = spansIn(marks, offset, offset + 1).find(({ from, to }) => to - from > 1 && to - from <= UNIT);
  const from = mark?.from ?? offset - offset % 4;
  return { from, to: Math.min(mark?.to ?? from + 4, size) };
}
