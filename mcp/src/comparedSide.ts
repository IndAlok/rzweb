import { address64 } from './location.js';
import { depths } from './passes.js';
import { stages } from './stages.js';
import { targetLabel, type RawRegion, type RawTarget } from './target.js';

const raw = 'raw image';

// how one side of a comparison was read.
export interface ComparedTarget {
  format: string;
  arch?: string;
  bits?: number;
  endian?: string;
  cpu?: string;
  base?: string;
  regions?: RawRegion[];
}

export interface ComparedSide {
  depth: number;
  // the build of the engine that saved it.
  savedBy?: string;
  sha256?: string;
  changedBlocks?: string;
}

// a file whose format rizin detected has a header. info is what rizin says about it.
export function comparedTarget(run: (command: string) => string, info: Record<string, unknown> | null, target?: RawTarget): ComparedTarget {
  const text = (value: unknown) => typeof value === 'string' && value ? value : undefined;
  if (info) {
    return { format: text(info.class) ?? text(info.bintype) ?? 'unknown', arch: text(info.arch),
      bits: typeof info.bits === 'number' ? info.bits : undefined, endian: text(info.endian), base: address64(info.baddr) ?? undefined };
  }
  if (!target) {
    return { format: raw, arch: run('e asm.arch').trim(), bits: Number(run('e asm.bits')),
      endian: run('e cfg.bigendian').trim() === 'true' ? 'BE' : 'LE', base: '0x0' };
  }
  const { arch, bits, bigEndian, cpu, base, regions } = target;
  return { format: raw, arch, bits, endian: bigEndian ? 'BE' : 'LE', cpu, base: address64(base) ?? undefined, regions };
}

const processor = ({ arch = 'unknown processor', bits = 0, endian, cpu }: ComparedTarget) => targetLabel({ arch, bits, bigEndian: endian === 'BE', cpu });

export function sideLabel(target: ComparedTarget) {
  return [target.format, processor(target), target.base && 'base ' + target.base,
    target.regions && target.regions.length > 1 && target.regions.length + ' regions'].filter(Boolean).join(' \u00b7 ');
}

export const depthLabel = (depth: number) => depth && stages[depth - 1] ? depths[stages[depth - 1]].name + ' (' + stages[depth - 1] + ')' : 'no analysis';

export const describeSide = (target: ComparedTarget | undefined, { depth, savedBy }: ComparedSide) =>
  [target && sideLabel(target), depthLabel(depth), savedBy && 'engine build ' + savedBy.slice(savedBy.indexOf(':') + 1).slice(0, 8)].filter(Boolean).join(' \u00b7 ');

export const sameProcessor = (a?: ComparedTarget, b?: ComparedTarget) =>
  !a || !b || (a.arch === b.arch && a.bits === b.bits && a.endian === b.endian);

const differ = (what: string, verb: string, baseline: string, current: string, meaning = '') =>
  'The ' + what + ' differ. The baseline ' + verb + ' ' + baseline + ' and this project ' + verb + ' ' + current + '.' + (meaning && ' ' + meaning);

// what the reader has to know about the two files before the rows mean anything.
export function targetWarnings(a?: ComparedTarget, b?: ComparedTarget) {
  if (!a || !b) return [];
  const article = ({ format }: ComparedTarget) => (format === raw ? 'a ' : '') + format;
  const warnings: string[] = [];
  if (!sameProcessor(a, b)) {
    warnings.push(differ('processors', 'is for', processor(a), processor(b), 'Records are only matched by name and contents, and code is not compared.'));
  }
  if (a.format !== b.format) warnings.push(differ('file formats', 'is', article(a), article(b)));
  if (a.base !== b.base) {
    warnings.push(differ('base addresses', 'starts at', a.base ?? '0x0', b.base ?? '0x0', 'What only moved with its file is listed as moved.'));
  } else if (a.format === raw && JSON.stringify(a.regions) !== JSON.stringify(b.regions)) {
    warnings.push('The raw images are mapped in different ways, so code can be missing or have moved on one side only.');
  }
  return warnings;
}

export function sideWarnings(a: ComparedSide, b: ComparedSide) {
  const warnings: string[] = [];
  if (a.depth !== b.depth) {
    warnings.push(differ('analysis depths', 'has', depthLabel(a.depth), depthLabel(b.depth), 'What only the deeper one finds is listed as a difference.'));
  }
  if (a.savedBy && b.savedBy && a.savedBy !== b.savedBy) {
    warnings.push('The two sides were saved by different builds of the engine, so some differences can come from the analysis and not from the file.');
  }
  return warnings;
}
