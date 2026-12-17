import type { Address } from '@/lib/rizin/analysisModel';
import { formatAddressShort } from '@/lib/utils/format';
import type { RzFunction, RzString } from '@/types/rizin';
import type { Work } from '@/lib/idle';
import { finding, matches, MAX_RESULTS, type Names } from '../ui/paletteSearch';
import type { NamedCommand } from './menus';

export interface Offer {
  id: string;
  label: string;
  note?: string;
  keys?: boolean;
  more?: string;
  code?: boolean;
  blocked?: string;
  run: () => void;
}

export interface OfferGroup {
  title: string;
  offers: Offer[];
  near?: number;
  rest?: string;
}
export type RankedGroup = OfferGroup & { near: number };

export interface Named {
  name: string;
  address: Address;
}

const MOST_COMMANDS = 8;
const MOST_PLACES = 20;
// one or two letters match nearly every string.
export const LEAST_TEXT = 3;

export function findCommandsNamed(commands: readonly NamedCommand[], query: string): NamedCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = ({ menu, label, setting }: NamedCommand) => {
    const name = label.toLowerCase();
    if (name === words.join(' ')) return 0;
    if (name.startsWith(words.join(' '))) return setting ? 3 : 1;
    if (words.every(word => name.includes(word))) return setting ? 4 : 2;
    return words.every(word => `${menu} ${label}`.toLowerCase().includes(word)) ? 5 : 6;
  };
  return [0, 1, 2, 3, 4, 5].flatMap(wanted => commands.filter(command => rank(command) === wanted)).slice(0, MOST_COMMANDS);
}

export const viewMatches = (query: string, { title, alias }: { title: string; alias?: string }) =>
  matches(query, title) || (!!alias && matches(query, alias));

export function withoutRepeats<T extends Named>(groups: { title: string; rows: T[] }[], known: Iterable<Named>, most: number) {
  const above = new Map<string, string[]>();
  const add = ({ address, name }: Named) => {
    const key = formatAddressShort(address);
    above.set(key, [...above.get(key) ?? [], name]);
  };
  for (const entry of known) add(entry);
  return groups.map(({ title, rows }) => {
    const left = title !== 'Flags' ? rows
      : rows.filter(({ address, name }) => !above.get(formatAddressShort(address))?.some(other => name.includes(other)));
    const shown = left.slice(0, most);
    shown.forEach(add);
    return { title, rows: shown };
  });
}

export interface Lists {
  functions: RzFunction[];
  strings: RzString[];
  places: readonly (Names<unknown> & { title: string })[];
}

export interface Found {
  text: string;
  functions: RzFunction[];
  strings: RzString[];
  places: { title: string; rows: Named[] }[];
}

// long lists are searched over several turns.
export function* foundIn({ functions, strings, places }: Lists, text: string): Work<Found> {
  const code = yield* finding({ rows: functions, name: fn => fn.name, other: fn => fn.original, at: fn => fn.offset }, text);
  const texts = text.length < LEAST_TEXT ? [] : yield* finding({ rows: strings, name: row => row.string, at: row => row.vaddr }, text);
  const groups = [];
  for (const list of places) {
    const rows = yield* finding(list, text);
    groups.push({ title: list.title, rows: rows.map(row => ({ name: list.name(row), address: list.at(row) as Address })) });
  }
  const above = [...code.map(fn => ({ name: fn.name, address: fn.offset })), ...texts.map(row => ({ name: '', address: row.vaddr! }))];
  return { text, functions: code, strings: texts, places: withoutRepeats(groups, above, MOST_PLACES) };
}

export const nearestFirst = (groups: readonly RankedGroup[]) => [...groups].sort((a, b) => a.near - b.near);

export const restOf = (count: number) => count > MAX_RESULTS ? `${count - MAX_RESULTS} more. Add a word to narrow them down.` : undefined;
