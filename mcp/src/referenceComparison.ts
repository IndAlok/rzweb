import { align } from './functionComparison.js';
import { address64 } from './location.js';
import type { AnalysisDifference, Entry } from './semanticComparison.js';

type Row = Record<string, unknown>;

export interface ReferenceSide {
  references: Row[];
  functions: Row[];
  // the start of each function that both sides have, with a number that they share.
  pairs: Map<string, number>;
  relative: (address: unknown) => string | null;
}

interface Place {
  // the same on both sides when only addresses differ.
  id: string;
  text: string;
  fn?: string;
}
interface Reference {
  from: Place;
  to: Place;
  type: string;
  at: bigint;
  pair?: number;
  entry: Entry;
}

const signed = (n: bigint) => (n < 0n ? '-0x' : '+0x') + (n < 0n ? -n : n).toString(16);
// a name that repeats an address says nothing about the contents. words such as added have no digit.
const plain = (name: string) => !/(?:^|[._])(?:0x|(?=[a-f]*\d))[0-9a-f]{4,16}(?:\.\d+)?$/i.test(name);

function placeReader({ functions, pairs, relative }: ReferenceSide, side: string) {
  const ranges = functions.flatMap(row => {
    const [start, first, end] = [row.offset, row.minbound, row.maxbound].map(address64);
    return start && first && end ? [{ start, first: BigInt(first), end: BigInt(end), name: String(row.name) }] : [];
  }).sort((a, b) => a.first < b.first ? -1 : a.first > b.first ? 1 : 0);
  const ends: bigint[] = [];
  for (const { end } of ranges) ends.push(ends.length && ends[ends.length - 1] > end ? ends[ends.length - 1] : end);
  return (address: string, name?: unknown): Place => {
    const at = BigInt(address);
    let low = 0;
    for (let high = ranges.length; low < high;) {
      const middle = (low + high) >> 1;
      if (ranges[middle].first <= at) low = middle + 1;
      else high = middle;
    }
    // of functions inside each other, the inner one.
    while (low > 0 && ranges[low - 1].end <= at) low = ends[low - 1] > at ? low - 1 : 0;
    if (low > 0) {
      const { start, name: own } = ranges[low - 1];
      const offset = at - BigInt(start);
      const pair = pairs.get(start);
      return { id: (pair === undefined ? side + start : 'function ' + pair) + signed(offset), text: own + (offset ? signed(offset) : ''), fn: start };
    }
    const position = relative(address);
    return typeof name === 'string' ? { id: plain(name) ? 'name ' + name : position ?? address, text: name }
      : { id: position ?? address, text: position ?? address };
  };
}

function read(source: ReferenceSide, side: string): Reference[] {
  const place = placeReader(source, side);
  const targets = new Map<string, Place>();
  return source.references.flatMap(row => {
    const [from, to] = [address64(row.from), address64(row.to)];
    if (!from || !to) return [];
    const type = String(row.type);
    const first = place(from);
    const last = targets.get(to) ?? place(to, row.name);
    targets.set(to, last);
    return [{ from: first, to: last, type, at: BigInt(from), pair: first.fn === undefined ? undefined : source.pairs.get(first.fn),
      entry: { name: `${type} ${first.text} \u2192 ${last.text}`, address: from, relative: null, data: { type, to } } }];
  });
}

// references have no name of their own. they belong together when they lead from the same place in the same function to the same target.
export function compareReferences(baseline: ReferenceSide, current: ReferenceSide, sameCode: boolean, sameCpu: boolean): AnalysisDifference[] {
  const rows: AnalysisDifference[] = [];
  let left = read(baseline, 'baseline ');
  let right = read(current, 'current ');
  const pair = (a: Reference, b: Reference, matchedBy: AnalysisDifference['matchedBy'], changes: string[] = []) => {
    const same = a.entry.address === b.entry.address && a.entry.data.to === b.entry.data.to;
    rows.push({ table: 'references', status: changes.length ? 'changed' : same ? 'unchanged' : 'moved', baseline: a.entry, current: b.entry,
      matchedBy, ...(changes.length && { changes }) });
  };
  const match = (matchedBy: AnalysisDifference['matchedBy'], identity: (row: Reference) => string, changes?: (a: Reference, b: Reference) => string[]) => {
    const waiting = new Map<string, Reference[]>();
    for (const row of right) {
      const id = identity(row);
      const rows = waiting.get(id);
      if (rows) rows.push(row);
      else waiting.set(id, [row]);
    }
    const counts = new Map<string, number>();
    for (const row of left) counts.set(identity(row), (counts.get(identity(row)) ?? 0) + 1);
    const used = new Set<Reference>();
    left = left.filter(row => {
      const id = identity(row);
      const others = waiting.get(id);
      // several that start in one place can't be told apart.
      if (others?.length !== 1 || counts.get(id) !== 1) return true;
      pair(row, others[0], matchedBy, changes?.(row, others[0]));
      used.add(others[0]);
      return false;
    });
    right = right.filter(row => !used.has(row));
  };
  const differences = (a: Reference, b: Reference) => [...(a.type === b.type ? [] : ['type']), ...(a.to.id === b.to.id ? [] : ['target'])];

  match('position', row => [row.type, row.from.id, row.to.id].join(' '));
  match('address', row => [row.type, row.entry.address, row.entry.data.to].join(' '));
  // new code in a function shifts what follows, so there they keep their order rather than their place.
  if (!sameCode) {
    const inOrder = (rows: Reference[]) => {
      const groups = new Map<number, Reference[]>();
      for (const row of rows) {
        // for another processor only the function that is reached says anything.
        if (row.pair === undefined || (!sameCpu && row.to.fn === row.from.fn)) continue;
        if (!groups.has(row.pair)) groups.set(row.pair, []);
        groups.get(row.pair)!.push(row);
      }
      for (const group of groups.values()) group.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
      return groups;
    };
    const key = (row: Reference) => row.type + ' ' + (row.to.fn === row.from.fn ? 'inside' : row.to.id);
    const others = inOrder(right);
    const used = new Set<Reference>();
    for (const [id, group] of inOrder(left)) {
      const candidates = others.get(id) ?? [];
      for (const [i, j] of align(group.map(key), candidates.map(key)) ?? []) {
        pair(group[i], candidates[j], 'order');
        used.add(group[i]).add(candidates[j]);
      }
    }
    left = left.filter(row => !used.has(row));
    right = right.filter(row => !used.has(row));
  }
  if (sameCpu) {
    match('position', row => row.from.id, differences);
    match('address', row => row.entry.address!, differences);
  }
  for (const row of left) rows.push({ table: 'references', status: 'removed', baseline: row.entry });
  for (const row of right) rows.push({ table: 'references', status: 'added', current: row.entry });
  return rows;
}
