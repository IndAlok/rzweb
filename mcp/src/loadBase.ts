import { address64 } from './location.js';
import { parseNativeJson } from './nativeJson.js';

type Run = (command: string) => string;

// a headerless file has no base. iIj is an error for a file that ends inside its header.
export function readBase(run: Run): string | undefined {
  const { bin } = parseNativeJson(run('ij')) as { bin?: { bintype?: string; baddr?: unknown } };
  return bin?.bintype ? address64(bin.baddr) ?? undefined : undefined;
}

// `ij` describes the selected file, and none is selected after that one was closed. the list names every base.
export function openedBase(run: Run, path: string): string | undefined {
  const line = run('obl').split('\n').find(entry => entry.trimEnd().endsWith(' ' + path));
  return address64(line?.match(/ ba:(0x[\da-f]+) /)?.[1]) ?? undefined;
}

// the setting can differ from where the file is until it is reopened. a saved project has to name the real base.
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
