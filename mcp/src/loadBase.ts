import { address64, mappingOf } from './location.js';
import { list, parseNativeJson } from './nativeJson.js';
import { lastEnd, shortEnd } from './target.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

// a headerless file has no base. iIj errors on a file cut off inside its header.
export function readBase(run: Run): string | undefined {
  const { bin } = parseNativeJson(run('ij')) as { bin?: { bintype?: string; baddr?: unknown } };
  return bin?.bintype ? address64(bin.baddr) ?? undefined : undefined;
}

// ask while at the own base: from where the last map would wrap around.
export function highestBase(run: Run, ownBase: string): string {
  const ends = (list(run, 'omlj') as Record<string, unknown>[]).map(row => BigInt(mappingOf(row)?.to ?? 0));
  const end = ends.reduce((a, b) => a > b ? a : b, BigInt(ownBase));
  const last = Number(run('e asm.bits')) <= 32 && end <= shortEnd ? shortEnd : lastEnd;
  return '0x' + (last - (end - BigInt(ownBase))).toString(16);
}

const wraps = (base: string, highest?: string) => highest !== undefined && BigInt(base) > BigInt(highest);

export const baseRefusal = (base: string, highest?: string) => wraps(base, highest)
  ? new ToolError('invalid-base', `This file cannot be loaded at base ${base}, because it would end behind the last address. Choose a base up to ${highest}.`)
  : new ToolError('open-failed', `This file cannot be loaded at base ${base}.`);

// only checked for a new project. an older one that wraps still opens.
export function checkBase(base?: string, highest?: string) {
  if (base && wraps(base, highest)) throw baseRefusal(base, highest);
}

// `ij` needs a selected file, and none is after a close. the list names every base.
export function openedBase(run: Run, path: string): string | undefined {
  const line = run('obl').split('\n').find(entry => entry.trimEnd().endsWith(' ' + path));
  return address64(line?.match(/ ba:(0x[\da-f]+) /)?.[1]) ?? undefined;
}

// the setting can differ from the real base until reopen, and a saved project needs the real one.
export function saveAtBase<T>(run: Run, base: string | undefined, save: () => T): T {
  const setting = base && run('e bin.baddr').trim();
  if (!setting || address64(setting) === base) return save();
  run('e bin.baddr=' + base);
  try {
    return save();
  } finally {
    run('e bin.baddr=' + setting);
  }
}
