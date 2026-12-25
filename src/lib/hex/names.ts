import { isLibrary } from '@/lib/utils/format';
import type { Work } from '@/lib/idle';
import type { Address } from '@/lib/rizin/analysisModel';
import { plainText } from '@/lib/utils/format';
import type { RzFunction, RzSection, RzString } from '@/types/rizin';
import { visibleCharacters } from './text';

const kinds = ['section', 'function', 'library', 'bookmark', 'record', 'string'] as const;

export interface ByteName {
  at: number;
  kind: (typeof kinds)[number];
  name: string;
}

export interface NamedParts {
  sections: readonly RzSection[];
  functions: readonly RzFunction[];
  strings: readonly RzString[];
  bookmarks: readonly { name: string; address: Address }[];
  offsetOf: (address: Address) => number | null;
}

const LONGEST = 80;
// names lie together with the others of the same piece of the file.
const PIECE = 1024;
// so many are looked at before the page gets a turn.
const AT_ONCE = 512;

export type ByteNames = ReadonlyMap<number, readonly ByteName[]>;

// what begins somewhere in the file. a large program has hundreds of thousands, so their texts are made ready when they are shown.
export function* byteNames({ sections, functions, strings, bookmarks, offsetOf }: NamedParts): Work<ByteNames> {
  const names = new Map<number, ByteName[]>();
  const add = (at: number | null, kind: ByteName['kind'], name: string) => {
    if (at === null) return;
    const piece = Math.floor(at / PIECE);
    const beside = names.get(piece);
    if (beside) beside.push({ at, kind, name }); else names.set(piece, [{ at, kind, name }]);
  };
  for (const { paddr, size, name } of sections) if (size > 0) add(paddr, 'section', name);
  for (const { address, name } of bookmarks) add(offsetOf(address), 'bookmark', name);
  let count = 0;
  for (const { offset, name } of functions) {
    add(offsetOf(offset), isLibrary(name) ? 'library' : 'function', name);
    if (++count % AT_ONCE === 0) yield;
  }
  for (const { paddr, string } of strings) {
    add(paddr, 'string', string);
    if (++count % AT_ONCE === 0) yield;
  }
  return names;
}

export const shownName = ({ at, kind, name }: ByteName): ByteName =>
  ({ at, kind, name: (kind === 'string' ? visibleCharacters : plainText)(name.slice(0, LONGEST)).slice(0, LONGEST) });

// those that begin in a range, in the order of the file.
export function namesIn(names: ByteNames, from: number, to: number): ByteName[] {
  const found: ByteName[] = [];
  for (let piece = Math.floor(from / PIECE); piece * PIECE < to; piece++) {
    for (const name of names.get(piece) ?? []) if (name.at >= from && name.at < to) found.push(name);
  }
  return found.sort((a, b) => a.at - b.at || kinds.indexOf(a.kind) - kinds.indexOf(b.kind)).map(shownName).filter(({ name }) => name);
}
