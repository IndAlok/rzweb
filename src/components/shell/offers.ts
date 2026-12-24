import type { Address } from '@/lib/rizin/analysisModel';
import { formatAddressShort } from '@/lib/utils/format';
import { matches, MAX_RESULTS } from '../ui/paletteSearch';
import type { NamedCommand } from './menus';

export interface Offer {
  id: string;
  label: string;
  // what it is or where it leads, at the right.
  note?: string;
  // a second line.
  more?: string;
  // names and addresses of the file.
  code?: boolean;
  blocked?: string;
  run: () => void;
}

export interface OfferGroup {
  title: string;
  offers: Offer[];
  // said below the offers when there are more.
  rest?: string;
}

export interface Named {
  name: string;
  address: Address;
}

const MOST_COMMANDS = 8;

// the commands of the menus that have all words of the query, those that start with it first.
export function findCommandsNamed(commands: readonly NamedCommand[], query: string): NamedCommand[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = ({ menu, label }: NamedCommand) => {
    const name = label.toLowerCase();
    if (name.startsWith(words.join(' '))) return 0;
    if (words.every(word => name.includes(word))) return 1;
    return words.every(word => `${menu} ${label}`.toLowerCase().includes(word)) ? 2 : 3;
  };
  return [0, 1, 2].flatMap(wanted => commands.filter(command => rank(command) === wanted)).slice(0, MOST_COMMANDS);
}

export const viewMatches = (query: string, { title, alias }: { title: string; alias?: string }) =>
  matches(query, title) || (!!alias && matches(query, alias));

// a flag that rizin made for something in another group is the same place once more.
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

export const restOf = (count: number) => count > MAX_RESULTS ? `${count - MAX_RESULTS} more. Add a word to narrow them down.` : undefined;
