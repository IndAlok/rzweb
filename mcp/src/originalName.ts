import { addressValue, type Address } from './location.js';

const signs = (text: string) => text.replace(/[^a-z0-9]/gi, '');

// the name that a function has in the file, when the one that rizin gave it has lost signs of it.
export function originalName(name: string, real: string, address: Address): string | undefined {
  const original = real.replace(/^imp\./, '');
  const plain = original.replace(/\(\)$/, '');
  // without the kind of the place, and without the address that tells two equal names apart.
  const kept = name.replace(/^(?:sym|method|dbg)\.(?:imp\.)?/, '').replace(/_(0x[\da-f]+)$/, (end, at) => addressValue(at) === address ? '' : end);
  if (!plain || kept === plain || kept.endsWith('.' + plain)) return undefined;
  return signs(kept) === signs(original) ? original : undefined;
}

// more says nothing, and a name can have a megabyte.
const LONGEST = 1024;

interface Row { name?: string; offset?: unknown; realname?: string }

const namesOf = (functions: readonly Row[]) => new Map(functions.flatMap(({ name, offset }): [Address, string][] => {
  const at = addressValue(offset);
  return at !== null && name && /^(?:sym|method|dbg)\./.test(name) ? [[at, name]] : [];
}));

// by the address of the function. read answers a command with its rows.
export function readOriginals(functions: readonly Row[], read: (command: string) => readonly Row[]): Map<Address, string> {
  const originals = new Map<Address, string>();
  const names = namesOf(functions);
  if (!names.size) return originals;
  // rizin makes a flag space that is asked for and not there.
  for (const { name: space } of read('fslj')) {
    if (space !== 'symbols' && space !== 'imports') continue;
    for (const { offset, realname } of read('flj @F:' + space)) {
      const at = addressValue(offset);
      const name = at !== null && !originals.has(at) && names.get(at);
      const original = name && realname && originalName(name, realname, at);
      if (original) originals.set(at, original.length > LONGEST ? original.slice(0, LONGEST) + '…' : original);
    }
  }
  return originals;
}

// the same for a list that is read again after every change. the flags of a large file have hundreds of megabytes, so only a
// function that was not there under its name before asks for them.
export function originalsReader(read: (command: string) => readonly Row[]) {
  let known = new Map<string, string | undefined>();
  return (functions: readonly Row[]): Map<Address, string> => {
    const named = [...namesOf(functions)].map(([at, name]) => ({ at, key: at + ' ' + name }));
    if (named.some(({ key }) => !known.has(key))) {
      const found = readOriginals(functions, read);
      known = new Map(named.map(({ at, key }) => [key, found.get(at)]));
    }
    return new Map(named.flatMap(({ at, key }): [Address, string][] => {
      const original = known.get(key);
      return original ? [[at, original]] : [];
    }));
  };
}
