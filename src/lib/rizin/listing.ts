import type { HighlightColor } from '../../../mcp/src/annotation';
import { instructionRow } from '../../../mcp/src/mappedPage';
import { mixed, stripAnsi } from '@/lib/utils';
import type { ActivePanel } from '@/stores/uiStore';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import { addAddress, addressValue, requireAddress, type Address } from './analysisModel';
import { buildCfgElements } from './graphs';
import type { FunctionDetailCacheEntry } from './rizinProtocol';

// the code on screen: a whole function, or a page of instructions from an address.
// linear is open until the engine has named the function around the address.
export interface ListingTarget {
  address: Address;
  linear?: boolean;
}

export const functionAtStart = (address: Address, functions: RzFunction[]) =>
  functions.find(fn => addressValue(fn.offset) === address);

const indexes = new WeakMap<RzDisasmLine[], ReadonlyMap<Address, number>>();

// the rows by the address where they start.
export function rowsByAddress(lines: RzDisasmLine[]): ReadonlyMap<Address, number> {
  let index = indexes.get(lines);
  if (!index) {
    // two lines can share an address, and the first one stands for it.
    const rows = new Map<Address, number>();
    for (let row = lines.length - 1; row >= 0; row--) rows.set(lines[row].offset, row);
    indexes.set(lines, index = rows);
  }
  return index;
}

// the row of an address, which can lie inside an instruction or a string. -1 when no row holds it.
export function rowAt(lines: RzDisasmLine[], address: Address) {
  const exact = rowsByAddress(lines).get(address);
  if (exact !== undefined) return exact;
  const at = BigInt(address);
  return lines.findIndex(({ offset, size }) => typeof offset === 'number' && typeof address === 'number' ? address > offset && address - offset < size
    : at > BigInt(offset) && at < BigInt(offset) + BigInt(size));
}

// where a jump leads. code that is already on screen stays.
export function follow(
  address: Address, functions: RzFunction[], shown: ListingTarget | null = null, lines: RzDisasmLine[] = [],
): ListingTarget {
  if (functionAtStart(address, functions)) {
    return shown?.address === address && shown.linear === false ? shown : { address, linear: false };
  }
  return shown && lines.some(line => line.offset === address) ? shown : { address };
}

// a function can own blocks far from its start and surround other functions, so its range decides nothing.
export const needsOwner = (view: ActivePanel, shown: ListingTarget | null) =>
  shown?.linear === undefined ? !!shown || view === 'graph' : shown.linear && view === 'graph';

// what a view shows for the current address. a function can disappear with an edit, an undo or a restored revision.
// known is false while the engine can't list its functions, owner is undefined until it has answered.
export function listingFor(
  view: ActivePanel, shown: ListingTarget | null, address: Address, functions: RzFunction[], known = true, owner?: Address | null,
): ListingTarget | null {
  if (known && shown?.linear === false && !functionAtStart(shown.address, functions)) return { address };
  if (owner === undefined || !needsOwner(view, shown)) return shown ?? (view === 'disasm' ? { address, linear: true } : null);
  if (owner !== null && functionAtStart(owner, functions)) return { address: owner, linear: false };
  return shown?.linear === undefined ? shown && { address, linear: true } : shown;
}

const near = (refs: { address: string; type: string }[]) =>
  refs.map(({ address, type }) => ({ addr: addressValue(address)!, type }));

// rizin writes a name behind a number in data that is an address. zero leads nowhere.
const pointer = (text: string) => addressValue(/^\.\w+ (0x0*[1-9a-f][\da-f]*) ; /.exec(text)?.[1]);

function disassemblyLines(disasm: unknown): RzDisasmLine[] {
  type Op = Record<string, unknown> | null;
  const parsed = disasm as { ops?: Op[]; instructions?: Op[] } | Op[] | null | undefined;
  const ops = [parsed, !Array.isArray(parsed) && parsed?.ops, !Array.isArray(parsed) && parsed?.instructions]
    .find((list): list is Op[] => Array.isArray(list)) ?? [];
  return ops.flatMap(op => {
    const offset = addressValue(op?.offset);
    if (!op || offset == null) return [];
    const row = instructionRow(op);
    const jump = addressValue(row.call ?? row.jump) ?? undefined;
    const fail = addressValue(row.fail) ?? undefined;
    const refs = near(row.references).filter(ref => ref.addr !== jump && ref.addr !== fail);
    const target = row.data ? pointer(row.text) : null;
    if (target !== null && !refs.some(({ addr }) => addr === target)) refs.push({ addr: target, type: 'DATA' });
    return [{
      offset, jump, fail,
      size: Number(op.size ?? 0),
      bytes: row.bytes,
      // strip ansi in case scr.color leaked escapes into the json.
      disasm: stripAnsi(row.text),
      type: String(op.type ?? ''),
      comment: row.comment,
      refs,
      xrefs: near(row.referenced_by),
      flags: row.flags,
      fn: op.fcn_addr === undefined ? undefined : addressValue(row.function),
    }];
  });
}

// where a line leads, its jump first. a condition that only goes on to the next line is no place to go.
export function leadsTo({ offset, size, jump, fail, refs }: RzDisasmLine): Address[] {
  const places = [jump, ...refs.map(({ addr }) => addr), fail === addAddress(offset, size) ? undefined : fail];
  return [...new Set(places)].filter(to => to !== undefined);
}

const tints: Record<HighlightColor, string> = {
  red: '#ef4444', green: '#22c55e', yellow: '#eab308', blue: '#3b82f6', magenta: '#d946ef', cyan: '#06b6d4',
};
// a colour from the terminal can be another one.
export const tintOf = (color: string) => tints[color as HighlightColor] ?? '#808080';

// a background with a part of the colour. both are written as #rrggbb.
export const tinted = (background: string, color: string) => mixed(background, tintOf(color), 0.3);

// the rows where the code of another function starts, or of none.
export function functionChanges(lines: RzDisasmLine[]) {
  const changes = new Map<number, Address | null>();
  let current: Address | null = null;
  lines.forEach(({ fn }, index) => {
    if (fn === undefined || fn === current) return;
    changes.set(index, fn);
    current = fn;
  });
  return changes;
}

// the line that an instruction belongs to: the first one with the closest address that is not behind it.
export function listingLine(addresses: (string | null)[], address: Address) {
  const at = BigInt(requireAddress(address));
  let line = -1;
  let closest = -1n;
  addresses.forEach((value, index) => {
    const start = value === null ? -1n : BigInt(value);
    if (start <= closest || start > at) return;
    closest = start;
    line = index;
  });
  return line;
}

export function readListing(detail: FunctionDetailCacheEntry) {
  const lines = disassemblyLines(detail.disasm);
  const last = lines[lines.length - 1];
  return {
    lines,
    message: detail.message, report: detail.report,
    // the pages around it. a function ends where its last block does.
    previous: addressValue(detail.previous),
    next: detail.next === undefined && last ? addAddress(last.offset, last.size) : addressValue(detail.next),
  };
}

export const readGraph = (detail: FunctionDetailCacheEntry) => buildCfgElements(detail.graph, Infinity, detail.blocks);
