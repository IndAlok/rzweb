import { address64 } from '../../../mcp/src/location';
import { parseLocation } from '@/lib/rizin/navigation';
import { checkNewTarget, targets, type RawTarget } from '../../../mcp/src/target';

export interface RegionDraft {
  offset: string;
  address: string;
  size: string;
  overlay?: boolean;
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
    target.regions = rows.map(({ offset, address, size, overlay }, i) => ({
      offset: parseLocation(offset) ?? -1,
      address: i ? virtual(address, parseLocation(size) ?? 0) : first,
      size: parseLocation(size) ?? -1,
      ...(overlay && { overlay: true as const }),
    }));
  }
  if (entry.trim()) target.entry = virtual(entry, 0);
  checkNewTarget(target, length);
  return target;
}

export const automatic = -1;
export const otherProcessor = targets.length;

export interface OpeningDraft {
  loader: number;
  arch: string;
  cpu: string;
  bits: number;
  bigEndian: boolean;
  base: string;
  regions: RegionDraft[];
  entry: string;
  loadBase: string;
}

export const emptyDraft: OpeningDraft = {
  loader: automatic, arch: '', cpu: '', bits: 0, bigEndian: false, base: '0x0', regions: [], entry: '', loadBase: '',
};

export const wayOf = ({ target, loadBase = '' }: { target?: RawTarget; loadBase?: string } = {}): OpeningDraft =>
  target ? draftOf(target) : { ...emptyDraft, loadBase };

export function readDraft(draft: OpeningDraft, length: number, ownBase?: string | null): { target?: RawTarget; loadBase?: string } {
  const { loader, arch, cpu, bits, bigEndian, base, regions, entry } = draft;
  if (loader === automatic) {
    const text = draft.loadBase.trim();
    if (!text || ownBase === null) return {};
    const loadBase = address64(text);
    if (!loadBase) throw new Error('Use a decimal or hexadecimal unsigned 64-bit address.');
    return loadBase === ownBase ? {} : { loadBase };
  }
  if (loader === otherProcessor && !(arch && bits)) throw new Error('Choose a processor.');
  const profile = loader === otherProcessor ? { arch, bits, bigEndian, ...(cpu && { cpu }) } : targets[loader];
  return { target: rawMapping(profile, base, regions, length, entry) };
}

export function draftOf({ arch = '', bits = 0, bigEndian = false, cpu = '', base = 0, regions = [], entry }: Partial<RawTarget>): OpeningDraft {
  const hex = (value: number | string) => address64(value) ?? '';
  const common = targets.findIndex((target) => !cpu && target.arch === arch && target.bits === bits && target.bigEndian === bigEndian);
  return {
    loader: common < 0 ? otherProcessor : common, arch, cpu, bits, bigEndian, base: hex(base), entry: entry === undefined ? '' : hex(entry), loadBase: '',
    regions: regions.map(({ offset, address, size, overlay }) => ({ offset: hex(offset), address: hex(address), size: hex(size), overlay })),
  };
}
