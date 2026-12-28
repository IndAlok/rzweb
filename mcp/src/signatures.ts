import { stripAnsi } from './command.js';
import { requireAddress, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import type { ReferenceData } from './referenceData.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface SignatureMatch {
  address: string;
  signature: string;
  name: string;
  previous: string;
}

export interface SignatureReceipt {
  changed: boolean;
  matches: SignatureMatch[];
  merged: number;
  replaced: number;
  targets?: string[];
}

const prefix = 'flirt.';
// rizin 0.10 errors on a pack with no signatures for this file.
const noneFits = /^core: (?:No signature file found in the sigdb|Cannot apply signatures due to unknown FLIRT arch)/;

// modules without a name in the dump are zeros.
const readable = (dump: string) => /^ *\d+\. [^:]*:\S/m.test(dump);

function named(run: Run) {
  const rows = parseNativeJson(run('aflj').trim() || '[]') as { offset: Address; name: string }[];
  return new Map(rows.map(({ offset, name }) => [requireAddress(offset), name]));
}

function flagged(run: Run) {
  const rows = parseNativeJson(run('flj').trim() || '[]') as { offset: Address; name: string }[];
  return rows.filter(({ name }) => name.startsWith(prefix)).map(({ offset, name }) => ({ address: requireAddress(offset), name }));
}

// rizin reports success for files it cannot read, so `logged` returns its log.
export function applySignatures(run: Run, logged: Run, { pack, signatures }: ReferenceData, folder: string, raw: boolean): SignatureReceipt {
  if (!signatures.length) throw new ToolError('invalid-argument', 'This file has no signatures.');
  if (pack && raw) {
    throw new ToolError('unsupported', 'Rizin picks the signatures of a pack by the file format, and raw bytes have none. Attach a single signature file.');
  }
  const before = named(run);
  if (!before.size) throw new ToolError('not-analyzed', 'Signatures name functions, and none are known yet. Analyze the file first.');
  const apply = (command: string) => {
    const [, reason] = /^ERROR: (?:FLIRT: )?(.+)/m.exec(stripAnsi(logged(command))) ?? [];
    if (reason && !(pack && noneFits.test(reason))) throw new ToolError('invalid-pack', 'Rizin cannot read these signatures: ' + reason);
  };
  const known = new Set(flagged(run).map(({ address, name }) => address + name));
  if (pack) {
    // only the pack counts, not the engine's own signatures.
    const settings = ['flirt.sigdb.path', 'flirt.sigdb.load.system', 'flirt.sigdb.load.home'].map(name => name + '=' + run('e ' + name).trim());
    for (const setting of [`flirt.sigdb.path=${folder}/sigdb`, 'flirt.sigdb.load.system=false', 'flirt.sigdb.load.home=false']) run('e ' + setting);
    try {
      apply('Fa');
    } finally {
      for (const setting of settings) run('e ' + setting);
    }
  } else apply('Fs ' + folder + '/' + signatures[0].path);
  const after = named(run);
  const matches = flagged(run).filter(({ address, name }) => !known.has(address + name)).map(({ address, name }) =>
    ({ address, signature: name.slice(prefix.length), name: after.get(address) ?? name, previous: before.get(address) ?? '' }));
  const merged = [...before.keys()].filter(address => !after.has(address)).length;
  const replaced = matches.filter(({ name, previous }) => previous.startsWith('dbg.') && name !== previous).length;
  const changed = !!matches.length || !!merged;
  // long dumps are cut, their first lines show a module.
  if (!changed && !signatures.some(({ path }) => readable(run(`Fd ${folder}/${path}~:..200`)))) {
    throw new ToolError('invalid-pack', 'This file has no signatures that Rizin can read. It is empty or damaged. Get the file again and add it once more.');
  }
  const targets = pack && !changed ? [...new Set(signatures.map(({ path }) => path.split('/').slice(1, 4).join(' ')))] : undefined;
  return { changed, matches, merged, replaced, ...(targets && { targets }) };
}
