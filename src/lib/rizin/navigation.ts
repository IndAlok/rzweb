import type { FlagPage } from '../../../mcp/src/flags';
import type { fileLinks } from '../../../mcp/src/fileLinks';
import { address64, addressValue, halfWidth, type Address } from '../../../mcp/src/location';
import type { RecordSearch, SearchResult } from '../../../mcp/src/workspaceSearch';
import type { ActivePanel } from '@/stores/uiStore';
import type { ListingTarget } from './listing';

export interface Place {
  view: ActivePanel;
  address: Address;
  listing: ListingTarget;
  offset: number;
  filter: string;
}
export interface Trail {
  places: Place[];
  index: number;
}
export const noTrail: Trail = { places: [], index: -1 };

// an open listing stays whichever function surrounds the address.
function shows(here: Place, next: Place) {
  return here.view === next.view && here.filter === next.filter && address64(here.address) === address64(next.address)
    && (here.view !== 'hex' || here.offset === next.offset)
    && (next.listing.linear === undefined || (here.listing.address === next.listing.address && here.listing.linear === next.listing.linear));
}
export function visit(trail: Trail, place: Place): Trail {
  const here = trail.places[trail.index];
  if (here && shows(here, place)) return trail;
  const places = [...trail.places.slice(0, trail.index + 1), place].slice(-128);
  return { places, index: places.length - 1 };
}
// keys move without new entries, so save the screen before leaving.
export function stay({ places, index }: Trail, place: Place): Trail {
  const at = Math.max(0, index);
  return { places: [...places.slice(0, at), place, ...places.slice(at + 1)], index: at };
}
export function neighbour({ places, index }: Trail, step: 1 | -1) {
  let next = index + step;
  while (places[next] && shows(places[index], places[next])) next += step;
  return places[next] ? next : null;
}
export function parseLocation(text: string): number | null {
  const input = text.trim();
  if (!/^(?:0x[0-9a-f]+|\d+)$/i.test(input)) return null;
  const address = Number(input);
  return Number.isSafeInteger(address) ? address : null;
}

interface Names {
  flags(space: string): Promise<FlagPage>;
  searchRecords(search: RecordSearch): SearchResult | Promise<SearchResult>;
  executeCommand(command: string): Promise<string>;
}

export async function findName(
  rizin: Names, name: string, functions: { name: string; offset: Address }[] = [],
): Promise<Address[] | null> {
  const fn = functions.find(entry => entry.name === name);
  const flag = fn ?? (await rizin.flags('*')).flags.find(entry => entry.name === name);
  if (flag) {
    // unknown names never reach the engine, which reads them as 0.
    const at = addressValue(flag.offset) ?? (/^[\w.:]+$/.test(name) ? addressValue((await rizin.executeCommand('%v ' + name)).trim()) : null);
    return at == null ? [] : [at];
  }
  const { total, hits } = await rizin.searchRecords({ domain: 'symbols', query: name, exact: true, caseSensitive: true });
  return total ? [...new Set(hits.flatMap(hit => addressValue(hit.address) ?? []))] : null;
}

export type Located = { address: Address } | { offset: number; address?: Address } | { shared: string };

const number = /^(file:)?(0x[0-9a-f]+|\d+)$/i;
const sum = /^(.*\S)\s*([+-])\s*(0x[0-9a-f]+|\d+)$/i;

// decimal, 0x, file:offset, a name, or one plus or minus a number.
// the engine would read more and execute parts of it.
export async function locate(
  rizin: Names, input: string, functions: { name: string; offset: Address }[], links: ReturnType<typeof fileLinks>, fileSize: number,
): Promise<Located> {
  const typed = input.trim();
  const half = halfWidth(typed);
  const text = number.test(half) || sum.test(half) ? half : typed;
  if (!text || /^0x$/i.test(text) || (/^(?:0x[0-9a-f]+|\d+)$/i.test(text) && addressValue(address64(text)) === null)) {
    throw new Error('Use a decimal or 0x unsigned 64-bit address.');
  }
  // names can end like a sum.
  let base = text;
  let delta = 0n;
  let places = number.test(text) ? null : await findName(rizin, text, functions);
  const [, head, sign, amount] = (!places && sum.exec(text)) || [];
  if (head) {
    base = head;
    delta = sign === '-' ? -BigInt(amount) : BigInt(amount);
    if (!number.test(base)) places = await findName(rizin, base, functions);
  }
  const [, file, value] = number.exec(base) ?? [];
  if (file) {
    const offset = Number(BigInt(value) + delta);
    if (offset < 0 || offset >= fileSize) throw new Error('Offset outside the file.');
    const addresses = links.addressesOf(offset);
    return addresses.length === 1 ? { address: addressValue(addresses[0])!, offset } : { offset };
  }
  if (value) places = [value.toLowerCase()];
  if (!places) throw new Error(`No function, flag or symbol is named “${base}”. Write an address as 0x… or in decimal.`);
  if (!places.length) throw new Error(`“${base}” has no address in this file.`);
  if (places.length > 1) return { shared: base };
  const address = addressValue(String(BigInt(places[0]) + delta));
  if (address === null) throw new Error('Address outside supported range.');
  return { address };
}

export interface TypeRow {
  type: string;
  kind: string;
  size: number;
}

// every second part is a type whose record says more than its size, longest first.
// a word before ( is a function unless * follows: Point (*rows)[3].
export function splitTypes(text: string, types: TypeRow[]) {
  // filtered first, as a regex of all names takes seconds.
  const names = types.filter(row => row.kind !== 'atomic' && row.size && text.includes(row.type)).map(row => row.type);
  if (!names.length) return [text];
  // older safari lacks lookbehind.
  const either = names.sort((a, b) => b.length - a.length)
    .map(name => (/^\w/.test(name) ? '\\b' : '\\B') + name.replace(/[^\w ]/g, '\\$&')).join('|');
  return text.split(new RegExp('(' + either + ')(?!\\w|\\s*\\((?!\\*))'));
}
