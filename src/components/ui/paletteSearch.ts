import type { Work } from '@/lib/idle';
import { tableAddress } from '@/lib/rizin/tableData';
import { halfWidth } from '../../../mcp/src/location';

export const MAX_RESULTS = 50;

// rows that can be found by their name or address.
export interface Names<T> {
  rows: readonly T[];
  name(row: T): string;
  // a second name that is searched as well.
  other?(row: T): string | undefined;
  at(row: T): unknown;
}

interface Entry {
  row: unknown;
  text: string;
  other?: string;
  // read when it is needed. null when the row has none.
  address?: string | null;
}

const BATCH = 1024;
const indexes = new WeakMap<object, Entry[]>();

// letters in order with others between them. runs score higher. -1 when one is missing.
function looseScore(query: string, text: string) {
  let last = -1;
  let score = 0;
  for (const letter of query) {
    const at = text.indexOf(letter, last + 1);
    if (at < 0) return -1;
    score += at === last + 1 ? 3 : 1;
    last = at;
  }
  return score;
}

export function matches(query: string, text: string) {
  return looseScore(query.toLowerCase(), text.toLowerCase()) >= 0;
}

// 0 and 1 are the whole name, alone or after a prefix such as "sym.".
function rank(query: string, text: string) {
  const at = text.indexOf(query);
  if (at < 0) return null;
  if (text === query) return 0;
  if (text.endsWith('.' + query)) return 1;
  if (at === 0) return 2;
  if (text.includes('.' + query)) return 3;
  if (/[a-z0-9]/.test(text[at - 1])) return 6;
  return at + query.length === text.length ? 4 : 5;
}
const nearer = (a: number | null, b: number | null) => a === null || b === null ? a ?? b : Math.min(a, b);
const isAddress = (query: string) => /^(?:0x)?[0-9a-f]+$/.test(query);

// how well a name or its address answers: 0 is the whole name, 1 its beginning, 2 a part, 4 only its letters. 3 is left for texts.
export function nearness(query: string, name: string, at?: unknown): number {
  const wanted = query.toLowerCase();
  const place = rank(wanted, name.toLowerCase());
  if (place !== null) return Math.min(2, place >> 1);
  return isAddress(wanted) && tableAddress(at)?.includes(wanted) ? 2 : 4;
}

// the best rows for the query. it stops now and then, so that the page stays quick with some hundred thousand names.
export function* finding<T>({ rows, name, other, at }: Names<T>, input: string): Work<T[]> {
  const query = input.toLowerCase();
  const addresses = isAddress(query);
  // the next letter goes on where the last one was.
  const entries = indexes.get(rows) ?? [];
  indexes.set(rows, entries);
  while (entries.length < rows.length) {
    const row = rows[entries.length];
    entries.push({ row, text: (name(row) || '').toLowerCase(), other: other?.(row)?.toLowerCase() });
    if (entries.length % BATCH === 0) yield;
  }
  const addressOf = (entry: Entry) => entry.address === undefined ? entry.address = tableAddress(at(entry.row as T)) || null : entry.address;
  const ranked: T[][] = [];
  let good = 0;
  let seen = 0;
  for (const entry of entries) {
    if (++seen % BATCH === 0) yield;
    let place = nearer(rank(query, entry.text), entry.other === undefined ? null : rank(query, entry.other)) ?? (addresses && addressOf(entry)?.includes(query) ? 5 : null);
    if (place !== null) good++;
    else {
      if (good >= MAX_RESULTS) continue;
      const score = Math.max(looseScore(query, entry.text), entry.other === undefined ? -1 : looseScore(query, entry.other));
      if (score < 0) continue;
      place = 7 + 3 * query.length - score;
    }
    const same = ranked[place] ??= [];
    if (same.length < MAX_RESULTS && addressOf(entry)) same.push(entry.row as T);
  }
  return ranked.flat().slice(0, MAX_RESULTS);
}

// a number, or a name or number with something added, is a place before it is a part of a name.
export const isPlace = (input: string) => /^(?:file:)?\d|\S\s*[+-]\s*(?:0x[0-9a-f]+|\d+)$/i.test(halfWidth(input));
// an address or an offset that needs no name.
export const isNumber = (input: string) => /^(?:file:)?(?:0x[0-9a-f]*|\d+)$/i.test(halfWidth(input));
