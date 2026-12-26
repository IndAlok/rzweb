import { functionAt } from './analysisModel.js';
import type { fileLinks } from './fileLinks.js';
import { hasHeader } from './functionComparison.js';
import { address64, addressValue, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';

// +0x4, or nothing from an address to itself.
export function distance(from: Address, to: Address) {
  const gap = BigInt(to) - BigInt(from);
  return gap ? (gap < 0n ? '-0x' : '+0x') + (gap < 0n ? -gap : gap).toString(16) : '';
}

export interface PathPart {
  name: string;
  // of a function whose name has lost signs.
  original?: string;
  address: Address;
}

// the section of an address, the function that owns it and the closest flag before it.
export function describeAddress(run: (command: string) => string, address: Address) {
  const read = (report: string) => {
    const answer = run(`${report} @ ${address}`);
    return answer.trim() ? parseNativeJson(answer) : null;
  };
  const part = (row: { name?: string } | undefined, at: unknown): PathPart | null =>
    row ? { name: String(row.name), address: addressValue(at)! } : null;
  // the empty first section of an elf file has no address, and rizin also takes the file offset of a section for its place.
  const section = hasHeader(run) ? read('iS.j')?.find((row: { vaddr?: unknown; vsize?: number }) => {
    const start = addressValue(row.vaddr);
    return start !== null && BigInt(address) >= BigInt(start) && BigInt(address) < BigInt(start) + BigInt(row.vsize ?? 0);
  }) : undefined;
  const fn = functionAt(() => read('afij'), address);
  const flag = read('fdj');
  return { section: part(section, section?.vaddr), fn: part(fn, fn?.offset), flag: part(flag, flag?.offset) };
}

// the way from the section to the address: over the function or else the closest flag, and the distance from there.
export function locationPath(
  address: Address, { section, fn, flag }: ReturnType<typeof describeAddress>, { offsetOf }: Pick<ReturnType<typeof fileLinks>, 'offsetOf'>,
): PathPart[] {
  // rizin also goes back to a flag of another section, or over a part of the memory where nothing is.
  const near = (at: PathPart) => section
    ? BigInt(at.address) >= BigInt(section.address) && !(at.address === section.address && at.name.startsWith('section.'))
    : offsetOf(address) !== null && offsetOf(at.address) === offsetOf(address)! - Number(BigInt(address) - BigInt(at.address));
  const named = fn ?? (flag && near(flag) ? flag : null);
  const start = named ?? section;
  const rest = start ? distance(start.address, address) : address64(address);
  return [section, named, rest ? { name: rest, address } : null].filter(part => part !== null);
}
