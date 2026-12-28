import { addressValue, type Address } from './location.js';

const signs = (text: string) => text.replace(/[^a-z0-9]/gi, '');

export function originalName(name: string, real: string, address: Address): string | undefined {
  const original = real.replace(/^imp\./, '');
  const plain = original.replace(/\(\)$/, '');
  const kept = name.replace(/^(?:sym|method|dbg)\.(?:imp\.)?/, '').replace(/_(0x[\da-f]+)$/, (end, at) => addressValue(at) === address ? '' : end);
  if (!plain || kept === plain || kept.endsWith('.' + plain)) return undefined;
  return signs(kept) === signs(original) ? original : undefined;
}

// a name can be a megabyte long.
const LONGEST = 1024;

interface Row { name?: string; offset?: unknown; realname?: string }

const namesOf = (functions: readonly Row[]) => new Map(functions.flatMap(({ name, offset }): [Address, string][] => {
  const at = addressValue(offset);
  return at !== null && name && /^(?:sym|method|dbg)\./.test(name) ? [[at, name]] : [];
}));

export function readOriginals(functions: readonly Row[], read: (command: string) => readonly Row[]): Map<Address, string> {
  const originals = new Map<Address, string>();
  const names = namesOf(functions);
  if (!names.size) return originals;
  // rizin creates a missing flag space when asked for it.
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

// flags of a large file take hundreds of megabytes, so only new function names ask for them.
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
