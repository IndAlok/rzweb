import type { HighlightColor } from '../../../mcp/src/annotation';
import { instructionRow } from '../../../mcp/src/mappedPage';
import { mixed, stripAnsi } from '@/lib/utils';
import type { ActivePanel } from '@/stores/uiStore';
import type { RzDisasmLine, RzFunction } from '@/types/rizin';
import { addAddress, addressValue, requireAddress, type Address } from './analysisModel';
import { buildCfgElements } from './graphs';
import type { FunctionDetailCacheEntry } from './rizinProtocol';

export interface ListingTarget {
  address: Address;
  linear?: boolean;
}

export const functionAtStart = (address: Address, functions: RzFunction[]) =>
  functions.find(fn => addressValue(fn.offset) === address);

const indexes = new WeakMap<RzDisasmLine[], ReadonlyMap<Address, number>>();

export function rowsByAddress(lines: RzDisasmLine[]): ReadonlyMap<Address, number> {
  let index = indexes.get(lines);
  if (!index) {
    const rows = new Map<Address, number>();
    for (let row = lines.length - 1; row >= 0; row--) rows.set(lines[row].offset, row);
    indexes.set(lines, index = rows);
  }
  return index;
}

export function rowAt(lines: RzDisasmLine[], address: Address) {
  const exact = rowsByAddress(lines).get(address);
  if (exact !== undefined) return exact;
  const at = BigInt(address);
  return lines.findIndex(({ offset, size }) => typeof offset === 'number' && typeof address === 'number' ? address > offset && address - offset < size
    : at > BigInt(offset) && at < BigInt(offset) + BigInt(size));
}

export function follow(
  address: Address, functions: RzFunction[], shown: ListingTarget | null = null, lines: RzDisasmLine[] = [],
): ListingTarget {
  if (functionAtStart(address, functions)) {
    return shown?.address === address && shown.linear === false ? shown : { address, linear: false };
  }
  return shown && lines.some(line => line.offset === address) ? shown : { address };
}

// function ranges can surround others, so ownership is asked.
export const needsOwner = (view: ActivePanel, shown: ListingTarget | null) =>
  shown?.linear === undefined ? !!shown || view === 'graph' : shown.linear && view === 'graph';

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

// rizin names data pointers after the number. zero leads nowhere.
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
      // in case scr.color leaks escapes into the json.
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

export function leadsTo({ offset, size, jump, fail, refs }: RzDisasmLine): Address[] {
  const places = [jump, ...refs.map(({ addr }) => addr), fail === addAddress(offset, size) ? undefined : fail];
  return [...new Set(places)].filter(to => to !== undefined);
}

const tints: Record<HighlightColor, string> = {
  red: '#ef4444', green: '#22c55e', yellow: '#eab308', blue: '#3b82f6', magenta: '#d946ef', cyan: '#06b6d4',
};
// terminal colours may be arbitrary.
export const tintOf = (color: string) => tints[color as HighlightColor] ?? '#808080';

// both colours are #rrggbb.
export const tinted = (background: string, color: string) => mixed(background, tintOf(color), 0.3);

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
    previous: addressValue(detail.previous),
    next: detail.next === undefined && last ? addAddress(last.offset, last.size) : addressValue(detail.next),
  };
}

export const readGraph = (detail: FunctionDetailCacheEntry) => buildCfgElements(detail.graph, Infinity, detail.blocks);
