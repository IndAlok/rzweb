import { address64 } from './location.js';
import { parseNativeJson } from './nativeJson.js';

type Run = (command: string) => string;

// a headerless file has no base. iIj is an error for a file that ends inside its header.
export function readBase(run: Run): string | undefined {
  const { bin } = parseNativeJson(run('ij')) as { bin?: { bintype?: string; baddr?: unknown } };
  return bin?.bintype ? address64(bin.baddr) ?? undefined : undefined;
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
