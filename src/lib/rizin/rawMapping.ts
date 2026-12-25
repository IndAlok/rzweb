import { address64 } from '../../../mcp/src/location';
import { parseLocation } from '@/lib/rizin/navigation';
import type { Placement } from '../../../mcp/src/containers/container';
import { targets, validateTarget, type RawTarget } from '../../../mcp/src/target';

export interface RegionDraft {
  offset: string;
  address: string;
  size: string;
}

export function rawMapping(
  profile: Omit<RawTarget, 'base'>,
  base: string,
  rows: RegionDraft[],
  length: number,
  entry = '',
) {
  function virtual(text: string, size: number) {
    const address = address64(text.trim());
    if (!address) throw new Error('Use a decimal or hexadecimal unsigned 64-bit address.');
    return Number.isSafeInteger(Number(address) + size) ? Number(address) : address;
  }
  const first = virtual(base, length);
  const target: RawTarget = { ...profile, base: first };
  if (rows.length) {
    target.regions = rows.map(({ offset, address, size }, i) => ({
      offset: parseLocation(offset) ?? -1,
      address: i ? virtual(address, parseLocation(size) ?? 0) : first,
      size: parseLocation(size) ?? -1,
    }));
  }
  if (entry.trim()) target.entry = virtual(entry, 0);
  validateTarget(target, length);
  return target;
}

export const automatic = -1;
export const otherProcessor = targets.length;

// what a form for opening a file holds.
export interface OpeningDraft {
  // automatic, a place in the list of common targets, or another processor.
  loader: number;
  arch: string;
  cpu: string;
  bits: number;
  bigEndian: boolean;
  // of a raw file.
  base: string;
  regions: RegionDraft[];
  // empty when nobody knows where its code begins.
  entry: string;
  // empty for the base that the file names.
  loadBase: string;
}

export const emptyDraft: OpeningDraft = {
  loader: automatic, arch: '', cpu: '', bits: 0, bigEndian: false, base: '0x0', regions: [], entry: '', loadBase: '',
};

export function readDraft(draft: OpeningDraft, length: number, ownBase?: string | null): { target?: RawTarget; loadBase?: string } {
  const { loader, arch, cpu, bits, bigEndian, base, regions, entry } = draft;
  if (loader === automatic) {
    const text = draft.loadBase.trim();
    if (!text || !ownBase) return {};
    const loadBase = address64(text);
    if (!loadBase) throw new Error('Use a decimal or hexadecimal unsigned 64-bit address.');
    return loadBase === ownBase ? {} : { loadBase };
  }
  if (loader === otherProcessor && !(arch && bits)) throw new Error('Choose a processor.');
  const profile = loader === otherProcessor ? { arch, bits, bigEndian, ...(cpu && { cpu }) } : targets[loader];
  return { target: rawMapping(profile, base, regions, length, entry) };
}

type Placed = Partial<Omit<Placement, 'base' | 'entry'>> & { base?: number | string; entry?: number | string };

// what a container says about a file inside it, or a proposal. the processor can be missing.
export function draftOf({ arch = '', bits = 0, bigEndian = false, cpu = '', base = 0, regions = [], entry }: Placed): OpeningDraft {
  const hex = (value: number | string) => typeof value === 'string' ? value : '0x' + value.toString(16);
  const common = targets.findIndex((target) => !cpu && target.arch === arch && target.bits === bits && target.bigEndian === bigEndian);
  return {
    loader: common < 0 ? otherProcessor : common, arch, cpu, bits, bigEndian, base: hex(base), entry: entry === undefined ? '' : hex(entry), loadBase: '',
    regions: regions.map(({ offset, address, size }) => ({ offset: hex(offset), address: hex(address), size: hex(size) })),
  };
}
