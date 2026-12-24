import { tableAddress } from '@/lib/rizin/tableData';

export const MAX_RESULTS = 50;

interface Entry<T> {
  item: T;
  text: string;
  address: string;
}

export function searchable<T>(items: readonly T[], name: (item: T) => string, at: (item: T) => unknown) {
  const entries: Entry<T>[] = [];
  for (const item of items) {
    const address = tableAddress(at(item));
    if (address) entries.push({ item, text: (name(item) || '').toLowerCase(), address });
  }
  return entries;
}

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
function rank(query: string, { text, address }: Entry<unknown>, addresses: boolean) {
  const at = text.indexOf(query);
  if (at < 0) return addresses && address.includes(query) ? 3 : null;
  if (text === query) return 0;
  const wordStart = at === 0 || !/[a-z0-9]/.test(text[at - 1]);
  if (wordStart && at + query.length === text.length) return 1;
  return at === 0 ? 2 : wordStart ? 3 : 4;
}

export function find<T>(entries: Entry<T>[], input: string) {
  const query = input.toLowerCase();
  const addresses = /^(?:0x)?[0-9a-f]+$/.test(query);
  const ranked: T[][] = [];
  let good = 0;
  for (const entry of entries) {
    let place = rank(query, entry, addresses);
    if (place !== null) good++;
    else {
      if (good >= MAX_RESULTS) continue;
      const score = looseScore(query, entry.text);
      if (score < 0) continue;
      place = 5 + 3 * query.length - score;
    }
    const same = ranked[place] ??= [];
    if (same.length < MAX_RESULTS) same.push(entry.item);
  }
  return { items: ranked.flat().slice(0, MAX_RESULTS), named: !!(ranked[0] || ranked[1]) };
}

// a number, or a name or number with something added, is a place before it is a part of a name.
export const isPlace = (input: string) => /^(?:file:)?\d/i.test(input) || /\S\s*[+-]\s*(?:0x[0-9a-f]+|\d+)$/i.test(input);
