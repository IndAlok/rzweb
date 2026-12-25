import { mapFile } from './fileMaps.js';
import { addAddress, address64, compareAddresses } from './location.js';
// Raw input bypasses the binary loader. Keep the target with the interpretation,
// never with the content-addressed artifact. these are the common ones. the engine
// knows more and refuses what it does not know.
export const targets = [
  { arch: 'x86', bits: 16, bigEndian: false },
  { arch: 'x86', bits: 32, bigEndian: false },
  { arch: 'x86', bits: 64, bigEndian: false },
  { arch: 'arm', bits: 16, bigEndian: false },
  { arch: 'arm', bits: 32, bigEndian: false },
  { arch: 'arm', bits: 64, bigEndian: false },
  { arch: 'ppc', bits: 32, bigEndian: true },
  { arch: 'riscv', bits: 64, bigEndian: false },
] as const;

export type RawTarget = {
  arch: string;
  bits: number;
  bigEndian: boolean;
  cpu?: string;
  base: number | string;
  regions?: RawRegion[];
  // where its code begins.
  entry?: number | string;
};
export const mostRegions = 4096;

// the addresses that a file brings along, for a target that names none.
export function placedTarget(
  { base, ...chosen }: Omit<RawTarget, 'base'> & { base?: RawTarget['base'] }, place?: Pick<RawTarget, 'base' | 'regions' | 'entry'>,
): RawTarget {
  return base === undefined ? { regions: place?.regions, entry: place?.entry, ...chosen, base: place?.base ?? 0 } : { ...chosen, base };
}

// Number inputs retain the ABI v1 range check. Strings carry exact uint64
// bases, including when the exclusive end crosses the safe integer bound.
function fits(address: unknown, length: number) {
  const base = address64(address);
  if (!base || !Number.isSafeInteger(length) || length < 1) return false;
  return typeof address === 'number'
    ? Number.isSafeInteger(address + length)
    : BigInt(base) + BigInt(length) <= 0xffffffffffffffffn;
}

function holds({ base, regions }: RawTarget, address: number | string, size: number) {
  const at = BigInt(address64(address)!);
  return (regions ?? [{ address: base, size }]).some((region) => at >= BigInt(region.address) && at < BigInt(region.address) + BigInt(region.size));
}

export function validateTarget(target: RawTarget, size?: number) {
  const length = size ?? 1;
  const word = (value: unknown) => typeof value === 'string' && /^[\w.+-]{1,64}$/.test(value);
  if (
    !target ||
    !word(target.arch) ||
    !Number.isInteger(target.bits) ||
    target.bits < 1 ||
    target.bits > 64 ||
    typeof target.bigEndian !== 'boolean' ||
    (target.cpu !== undefined && !word(target.cpu)) ||
    !fits(target.base, length)
  )
    throw new Error('Invalid raw target or mapping.');
  if (target.entry !== undefined && (address64(target.entry) === null || size !== undefined && !holds(target, target.entry, size)))
    throw new Error('The entry is outside of the file.');
  const regions = target.regions;
  if (regions === undefined) return;
  if (
    !Array.isArray(regions) ||
    !regions.length ||
    regions.length > mostRegions ||
    regions[0]?.offset !== 0 ||
    address64(regions[0].address) !== address64(target.base)
  ) {
    throw new Error(
      `Start the first region at file offset zero and the selected base. Use up to ${mostRegions.toLocaleString('en')} regions.`,
    );
  }
  const hex = (value: number) => '0x' + value.toString(16);
  let end = 0;
  regions.forEach((region, i) => {
    const name = `Region ${i + 1}`;
    if (!region || !Number.isSafeInteger(region.offset) || region.offset < 0 || !Number.isSafeInteger(region.offset + region.size) ||
      !fits(region.address, region.size) || (region.overlay !== undefined && region.overlay !== true) || (region.overlay && !i)) {
      throw new Error(`${name} needs a file offset, an address and a length.`);
    }
    const last = region.offset + region.size;
    if (size !== undefined && last > size) throw new Error(`${name} ends at file offset ${hex(last)}, but the file ends at ${hex(size)}.`);
    if (region.overlay) return;
    if (region.offset < end) throw new Error(`${name} begins before the end of the region above. Keep the order of the file, or make it an overlay.`);
    end = last;
  });
  const ordered = regions.map((region, i) => ({ ...region, i })).filter(({ overlay }) => !overlay)
    .sort((a, b) => compareAddresses(address64(a.address), address64(b.address)));
  for (let i = 1; i < ordered.length; i++) {
    if (BigInt(ordered[i - 1].address) + BigInt(ordered[i - 1].size) > BigInt(ordered[i].address)) {
      const [first, second] = [ordered[i - 1].i + 1, ordered[i].i + 1].sort((a, b) => a - b);
      throw new Error(`Regions ${first} and ${second} overlap in memory. Make region ${second} an overlay to keep both.`);
    }
  }
}

// where the engine maps a file offset. null when no region holds it.
export function rawAddress({ base, regions }: RawTarget, offset: number) {
  const region = regions ? regions.find(({ offset: start, size }) => offset >= start && offset < start + size) : { offset: 0, address: base };
  return region ? addAddress(region.address, offset - region.offset) : null;
}

export function targetLabel(target: Omit<RawTarget, 'base'>) {
  const cpu = target.cpu ? ' · ' + target.cpu : '';
  return target.arch + cpu + ' · ' + target.bits + '-bit · ' + (target.bigEndian ? 'big endian' : 'little endian');
}

// an overlay may lie over other regions. the last one is on top.
export type RawRegion = { offset: number; address: number | string; size: number; overlay?: true };
export type MapRaw = (id: number, offset: number, address: number | string, size: number) => number;
export type OpenRaw = (id: number, path: string, arch: string, bits: number, big: number,
  base: number | string, cache: number) => number;

interface Module {
  cwrap(name: string, result: string, args: string[]): (...args: unknown[]) => unknown;
}

// A legacy numeric bridge may only receive safe integers. Do not allow
// cwrap's implicit conversion of a decimal or hexadecimal address string.
export function rawBridge(mod: Module): { openRaw?: OpenRaw; mapRaw?: MapRaw } {
  const api = mod as Module & Record<string, unknown>;
  const has = (name: string) => typeof api['_' + name] === 'function';
  const exact = has('rzweb_open_raw64') && has('rzweb_map_raw64');
  const arg = exact ? 'string' : 'number';
  const pack = (value: number | string) => {
    const address = address64(value);
    if (address == null) throw new Error('Invalid address');
    if (exact) return address;
    if (typeof value !== 'number') throw new Error('This raw address requires session ABI v2.');
    return value;
  };
  const open = exact || has('rzweb_open_raw') ? mod.cwrap(exact ? 'rzweb_open_raw64' : 'rzweb_open_raw',
    'number', ['number', 'string', 'string', 'number', 'number', arg, 'number']) : undefined;
  const map = exact || has('rzweb_map_raw') ? mod.cwrap(exact ? 'rzweb_map_raw64' : 'rzweb_map_raw',
    'number', ['number', 'number', arg, 'number']) : undefined;
  return {
    openRaw: open ? (id, path, arch, bits, big, base, cache) =>
      Number(open(id, path, arch, bits, big, pack(base), cache)) : undefined,
    mapRaw: map ? (id, offset, address, size) => Number(map(id, offset, pack(address), size)) : undefined,
  };
}

// the parts of a target that the open call does not take.
export function configureTarget(run: (command: string) => string, id: number, target: RawTarget, map?: MapRaw) {
  if (target.cpu) {
    // the setting itself takes any name.
    if (!run('e asm.cpu=?').split(/\s+/).includes(target.cpu)) throw new Error(`The ${target.arch} decoder has no cpu named ${target.cpu}.`);
    run('e asm.cpu=' + target.cpu);
  }
  if (target.regions && !map) throw new Error('This runtime does not support multiple raw regions.');
  for (const { offset, address, size, overlay } of target.regions ?? []) {
    if (overlay) mapFile(run, { offset, address: address64(address)!, size });
    else if (!map!(id, offset, address, size))
      throw new Error('Cannot map raw region at ' + address64(address));
  }
  if (target.entry === undefined) return;
  // the lowest bit of a thumb address only says that it is one.
  const entry = BigInt(target.entry) & ~(target.arch === 'arm' && target.bits === 16 ? 1n : 0n);
  // the analysis of a file without a header begins at this flag, and else at the cursor.
  run('f entry0 1 @ ' + entry);
  run('s ' + entry);
}
