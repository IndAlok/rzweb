import { stripAnsi } from './command.js';
import { requireAddress, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import type { ReferenceData } from './referenceData.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface SignatureMatch {
  address: string;
  signature: string;
  // the function has the name of its signature, unless a person or a symbol named it.
  name: string;
  previous: string;
}

export interface SignatureReceipt {
  changed: boolean;
  matches: SignatureMatch[];
  // functions that became part of a matched one, because its signature is longer.
  merged: number;
  // functions whose names came from a debug file. rizin gives them the name of the signature.
  replaced: number;
  // the targets that a pack covers, for a file where nothing matched.
  targets?: string[];
}

const prefix = 'flirt.';
// rizin 0.10 reports a pack without signatures for this file as an error.
const noneFits = /^core: (?:No signature file found in the sigdb|Cannot apply signatures due to unknown FLIRT arch)/;

function named(run: Run) {
  const rows = parseNativeJson(run('aflj').trim() || '[]') as { offset: Address; name: string }[];
  return new Map(rows.map(({ offset, name }) => [requireAddress(offset), name]));
}

function flagged(run: Run) {
  const rows = parseNativeJson(run('flj').trim() || '[]') as { offset: Address; name: string }[];
  return rows.filter(({ name }) => name.startsWith(prefix)).map(({ offset, name }) => ({ address: requireAddress(offset), name }));
}

// names functions by the code they have. folder is where the files of the data lie for the engine.
// logged runs a command and returns what rizin logged, because it reports success for a file that it cannot read.
export function applySignatures(run: Run, logged: Run, { pack, signatures }: ReferenceData, folder: string, raw: boolean): SignatureReceipt {
  if (!signatures.length) throw new ToolError('invalid-argument', 'This file has no signatures.');
  if (pack && raw) {
    throw new ToolError('unsupported', 'Rizin picks the signatures of a pack by the file format, and raw bytes have none. Attach a single signature file.');
  }
  const before = named(run);
  if (!before.size) throw new ToolError('invalid-argument', 'Signatures name functions, and none are known yet. Analyze the file first.');
  const apply = (command: string) => {
    const [, reason] = /^ERROR: (?:FLIRT: )?(.+)/m.exec(stripAnsi(logged(command))) ?? [];
    if (reason && !(pack && noneFits.test(reason))) throw new ToolError('invalid-pack', 'Rizin cannot read these signatures: ' + reason);
  };
  const known = new Set(flagged(run).map(({ address, name }) => address + name));
  if (pack) {
    // only the pack counts, not the signatures that come with the engine.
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
  const targets = pack && !changed ? [...new Set(signatures.map(({ path }) => path.split('/').slice(1, 4).join(' ')))] : undefined;
  return { changed, matches, merged, replaced, ...(targets && { targets }) };
}
