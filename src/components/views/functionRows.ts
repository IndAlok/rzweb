import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { formatAddressShort, isLibrary } from '@/lib/utils/format';
import type { RzFunction } from '@/types/rizin';

export type FunctionOrder = 'address' | 'name' | 'size' | 'callers';
export const functionOrders: Record<FunctionOrder, string> = { address: 'Address', name: 'Name', size: 'Largest first', callers: 'Most callers first' };

// rizin puts the kind of a place in front of its name.
const tones = [[/^(fcn|sym|dbg|method|main|entry\d*)(\.|$)/, 'text-func'], [/^str\./, 'text-text'], [/^(obj|data)\./, 'text-data']] as const;

// the colour of a name, as in the listing.
export const nameTone = (name = '') => isLibrary(name) ? 'text-lib' : tones.find(([kind]) => kind.test(name))?.[1];

// the colour of a symbol, by what the file says it stands for.
export const symbolTone = ({ type, is_imported: imported }: { type?: string; is_imported?: boolean }) =>
  imported ? 'text-lib' : type === 'FUNC' ? 'text-func' : type === 'OBJ' ? 'text-data' : undefined;

const byAddress = (a: Address, b: Address) => typeof a === 'number' && typeof b === 'number' ? a - b : BigInt(a) < BigInt(b) ? -1 : Number(BigInt(a) > BigInt(b));

// the functions with the text in their name or address, in the wanted order.
export function functionRows(functions: readonly RzFunction[], filter: string, order: FunctionOrder): RzFunction[] {
  const term = filter.trim().toLowerCase();
  const rows = functions.filter(fn => typeof fn?.name === 'string'
    && (!term || fn.name.toLowerCase().includes(term) || fn.original?.toLowerCase().includes(term) || formatAddressShort(fn.offset).includes(term)));
  if (order === 'name') return rows.sort((a, b) => a.name.localeCompare(b.name));
  if (order === 'size') return rows.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  if (order === 'callers') return rows.sort((a, b) => (b.calls ?? 0) - (a.calls ?? 0));
  return rows.sort((a, b) => byAddress(a.offset, b.offset));
}

// the digits of the longest address and of the largest size.
export function columnDigits(functions: readonly RzFunction[]) {
  let [address, size] = [0n, 0];
  for (const fn of functions) {
    const at = BigInt(fn.offset);
    if (at > address) address = at;
    if ((fn.size ?? 0) > size) size = fn.size!;
  }
  return { address: Math.max(4, address.toString(16).length), size: Math.max(3, String(size).length) };
}

// the function before or after an address, for the keys that go through them.
export function besideFunction(functions: readonly RzFunction[], address: Address, by: -1 | 1): RzFunction | undefined {
  const here = BigInt(addressValue(address) ?? 0);
  let found: RzFunction | undefined;
  for (const fn of functions) {
    const at = BigInt(fn.offset);
    if (by > 0 ? at <= here : at >= here) continue;
    if (!found || (by > 0 ? at < BigInt(found.offset) : at > BigInt(found.offset))) found = fn;
  }
  return found;
}

export interface DrawnRow { row: string; element: number }

// the element for each row. a row that stays keeps its own, a new one takes over what stood at its place and is not needed any more.
// only a new order of the rows moves an element.
export function rowElements(rows: readonly string[], before: readonly DrawnRow[]): DrawnRow[] {
  const wanted = new Set(rows);
  const places = new Map(before.map(({ row }, place) => [row, place]));
  let [next, unused] = [0, 1 + Math.max(-1, ...before.map(({ element }) => element))];
  return rows.map(row => {
    let place = places.get(row);
    if (place === undefined) {
      if (next >= before.length || wanted.has(before[next].row)) return { row, element: unused++ };
      place = next;
    }
    next = Math.max(next, place + 1);
    return { row, element: before[place].element };
  });
}
