import { address64 } from './location.js';
import { depths, type Runs } from './passes.js';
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
  // the depth of an analysis that later changes made invalid, or 0 for functions without a known one. what it found is still there.
  outdated?: number;
  // the build of the engine that saved it.
  savedBy?: string;
  sha256?: string;
  changedBlocks?: string;
}

export function outdatedDepth(run: (command: string) => string, depth: number, runs: Runs) {
  if (depth) return undefined;
  const reached = Math.max(0, ...stages.map((stage, i) => runs[stage] ? i + 1 : 0));
  return reached || (Number(run('aflc')) > 0 ? 0 : undefined);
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
    target.regions && target.regions.length > 1 && target.regions.length + ' regions'].filter(Boolean).join(', ');
}

export const depthLabel = (depth: number) => depth && stages[depth - 1] ? depths[stages[depth - 1]].name + ' (' + stages[depth - 1] + ')' : 'no analysis';

const analysisLabel = ({ depth, outdated }: ComparedSide) =>
  outdated === undefined ? depthLabel(depth) : outdated ? 'outdated ' + depthLabel(outdated) : 'functions without a complete analysis';

export const describeSide = (target: ComparedTarget | undefined, { depth, outdated, savedBy }: ComparedSide) =>
  [target && sideLabel(target), analysisLabel({ depth, outdated }), savedBy && 'engine build ' + savedBy.slice(savedBy.indexOf(':') + 1).slice(0, 8)].filter(Boolean).join(', ');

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
  const reached = ({ depth, outdated = depth }: ComparedSide) => outdated;
  // nothing is known about the depth of functions without a complete analysis.
  if (reached(a) !== reached(b) && a.outdated !== 0 && b.outdated !== 0) {
    warnings.push(differ('analysis depths', 'has', depthLabel(reached(a)), depthLabel(reached(b)), 'What only the deeper one finds is listed as a difference.'));
  }
  for (const [name, { outdated }, wayOut] of [['The baseline', a, ''], ['This project', b, ' Analyze it again to compare its present state.']] as const) {
    if (outdated) {
      warnings.push(`${name} was edited, moved to another base address or opened with another engine build after its analysis, ${depthLabel(outdated)}. `
        + 'What that analysis found is compared.' + wayOut);
    } else if (outdated === 0 && a.outdated !== b.outdated) warnings.push(`${name} has functions, but no complete analysis of its present bytes. The functions it has are compared.` + wayOut);
  }
  if (a.savedBy && b.savedBy && a.savedBy !== b.savedBy) {
    warnings.push('The two sides were saved by different builds of the engine, so some differences can come from the analysis and not from the file.');
  }
  return warnings;
}
