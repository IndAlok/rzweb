import { mapFile, type MapChanges } from './fileMaps.js';
import { addAddress, address64, compareAddresses } from './location.js';
import { ToolError } from './toolError.js';
// raw input has no loader, so its target belongs to the project, not the file.
// these are the common ones, the engine knows more.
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
  entry?: number | string;
};
export const mostRegions = 4096;

export function placedTarget(
  { base, ...chosen }: Omit<RawTarget, 'base'> & { base?: RawTarget['base'] }, place?: Pick<RawTarget, 'base' | 'regions' | 'entry'>,
): RawTarget {
  return base === undefined ? { regions: place?.regions, entry: place?.entry, ...chosen, base: place?.base ?? 0 } : { ...chosen, base };
}

// added or raised ranges become overlays.
export function presentTarget(target: RawTarget, { front, removed }: MapChanges, fileSize: number, size: number): RawTarget {
  const keyOf = ({ offset, address, size }: RawRegion) => [offset, address64(address), size].join(' ');
  const changed = new Set([...front, ...removed].map(keyOf));
  const whole = { offset: 0, address: target.base, size: fileSize };
  const opened: RawRegion[] = target.regions ?? [whole];
  const now = [...opened.filter(region => !changed.has(keyOf(region))), ...front.map(({ offset, address, size }): RawRegion => ({ offset, address, size, overlay: true }))];
  const covers = (a: RawRegion, b: RawRegion) =>
    BigInt(a.address) < BigInt(b.address) + BigInt(b.size) && BigInt(b.address) < BigInt(a.address) + BigInt(a.size);
  const lowest = now.findIndex((region, i) => !region.offset && !now.slice(0, i).some(other => covers(other, region)));
  if (lowest < 0) {
    throw new ToolError('invalid-argument', 'The mapping of this project was changed and no longer begins with the start of the file, so it cannot be taken. Enter the regions yourself.');
  }
  const { overlay: _overlay, ...first } = now[lowest];
  const rest = now.filter((_, i) => i !== lowest);
  if (!target.regions && keyOf(first) === keyOf(whole)) first.size = size;
  return { ...target, base: first.address, regions: [first, ...now[lowest] === opened[0] ? rest : rest.map(region => ({ ...region, overlay: true as const }))] };
}

export const lastEnd = 0xffffffffffffffffn;
export const shortEnd = 0x100000000n;

// numbers keep abi v1's range check. strings carry any 64-bit base, also past the safe range.
function fits(address: unknown, length: number) {
  const base = address64(address);
  if (!base || !Number.isSafeInteger(length) || length < 1) return false;
  return typeof address === 'number'
    ? Number.isSafeInteger(address + length)
    : BigInt(base) + BigInt(length) <= lastEnd;
}

function requireRoom(what: string, address: unknown, length: number, end = lastEnd) {
  const base = address64(address);
  if (base && Number.isSafeInteger(length) && length > 0 && BigInt(base) + BigInt(length) > end) {
    throw new ToolError('invalid-base', `${what} has ${length.toLocaleString('en')} bytes and does not fit above ${base}. Choose an address up to 0x${(end - BigInt(length)).toString(16)}.`);
  }
}

// only for new projects, older ones still open.
export function checkNewTarget(target: RawTarget, size: number) {
  validateTarget(target, size);
  if (target.bits > 32) return;
  const parts = target.regions?.map((region, i) => ({ ...region, name: `Region ${i + 1}` })) ?? [{ name: 'The file', address: target.base, size }];
  for (const { name, address, size } of parts) if (size <= Number(shortEnd)) requireRoom(name, address, size, shortEnd);
}

function holds({ base, regions }: RawTarget, address: number | string, size: number) {
  const at = BigInt(address64(address)!);
  return (regions ?? [{ address: base, size }]).some((region) => at >= BigInt(region.address) && at < BigInt(region.address) + BigInt(region.size));
}

export function validateTarget(target: RawTarget, size?: number) {
  const length = size ?? 1;
  requireRoom('The file', target?.base, length);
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
    requireRoom(name, region?.address, region?.size);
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

export function rawAddress({ base, regions }: RawTarget, offset: number) {
  const region = regions ? regions.find(({ offset: start, size }) => offset >= start && offset < start + size) : { offset: 0, address: base };
  return region ? addAddress(region.address, offset - region.offset) : null;
}

export function targetLabel(target: Omit<RawTarget, 'base'>) {
  return [target.arch, target.cpu, target.bits + '-bit', target.bigEndian ? 'big endian' : 'little endian'].filter(Boolean).join(', ');
}

// the last overlay is on top.
export type RawRegion = { offset: number; address: number | string; size: number; overlay?: true };
export type MapRaw = (id: number, offset: number, address: number | string, size: number) => number;
export type OpenRaw = (id: number, path: string, arch: string, bits: number, big: number,
  base: number | string, cache: number) => number;

interface Module {
  cwrap(name: string, result: string, args: string[]): (...args: unknown[]) => unknown;
}

// older bridges take safe integers only, and cwrap silently converts a string address.
// options are lines: the letter, then its value.
export type OpenWith = (id: number, path: string, options: string, writeMode: number, cache: number) => number;

export function rawBridge(mod: Module): { openRaw?: OpenRaw; mapRaw?: MapRaw; openWith?: OpenWith } {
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
    openWith: has('rzweb_open_with')
      ? mod.cwrap('rzweb_open_with', 'number', ['number', 'string', 'string', 'number', 'number']) as OpenWith : undefined,
    mapRaw: map ? (id, offset, address, size) => Number(map(id, offset, pack(address), size)) : undefined,
  };
}

export function configureTarget(run: (command: string) => string, id: number, target: RawTarget, map?: MapRaw) {
  if (target.cpu) {
    // the setting accepts any name, so check the list.
    const known = run('e asm.cpu=?').split(/\s+/).filter(Boolean);
    if (!known.includes(target.cpu)) {
      throw new ToolError('invalid-argument', `The ${target.arch} decoder has no cpu named ${target.cpu}. ` + (known.length ? `cpu takes ${known.join(', ')}.` : 'Leave cpu out.'));
    }
    run('e asm.cpu=' + target.cpu);
  }
  if (target.regions && !map) throw new Error('This runtime does not support multiple raw regions.');
  for (const { offset, address, size, overlay } of target.regions ?? []) {
    if (overlay) mapFile(run, { offset, address: address64(address)!, size });
    else if (!map!(id, offset, address, size))
      throw new Error('Cannot map raw region at ' + address64(address));
  }
  if (target.entry === undefined) return;
  // the low bit of a thumb address only marks it as thumb.
  const entry = BigInt(target.entry) & ~(target.arch === 'arm' && target.bits === 16 ? 1n : 0n);
  // analysis of a headerless file starts at this flag, else at the cursor.
  run('f entry0 1 @ ' + entry);
  run('s ' + entry);
}
