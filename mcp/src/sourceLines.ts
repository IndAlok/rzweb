import { addressValue, type Address } from './location.js';
import { projectPath } from './projectFiles.js';

export interface SourceLine {
  // the whole path, as the compiler wrote it.
  file: string;
  line: number;
}

type Row = Partial<SourceLine> & { addr: unknown };

export interface LineSample {
  address: Address;
  at: SourceLine | null;
}

// each address belongs to its first line. one that ends the code of a file has none.
export function lineSamples(rows: unknown[]) {
  const found: LineSample[] = [];
  for (const { file, line, addr } of rows as Row[]) {
    const address = addressValue(addr);
    if (address === null) continue;
    const last = found[found.length - 1];
    const at = file && line ? { file, line } : null;
    if (last?.address !== address) found.push({ address, at });
    else if (!last.at) last.at = at;
  }
  return found;
}

// what rizin writes beside an instruction: the line that starts right there.
export const lineStarts = (rows: unknown[]) =>
  new Map(lineSamples(rows).flatMap(({ address, at }) => at ? [[address, at] as const] : []));

// the line of the code at an address.
export function lineAt(samples: LineSample[], address: Address): SourceLine | null {
  let best = { from: -1n, at: null as SourceLine | null };
  for (const { address: start, at } of samples) {
    const from = BigInt(start);
    if (from <= BigInt(address) && from > best.from) best = { from, at };
  }
  return best.at;
}

// a listing names a line where it changes, not at each instruction.
export function linesShown(offsets: Address[], starts: ReadonlyMap<Address, SourceLine>) {
  const shown = new Map<Address, SourceLine>();
  let last: SourceLine | undefined;
  for (const offset of offsets) {
    const at = starts.get(offset);
    if (!at || (at.file === last?.file && at.line === last.line)) continue;
    shown.set(offset, last = at);
  }
  return shown;
}

// a common folder says nothing. files that share a name keep what tells them apart.
export function shortPaths(paths: Iterable<string>) {
  const all = [...new Set(paths)];
  const folders = all.map(path => path.split(/[\\/]/).slice(0, -1));
  let common = 0;
  while (folders.length && common < folders[0].length && folders.every(folder => folder[common] === folders[0][common])) common++;
  return new Map(all.map(path => [path, path.split(/[\\/]/).slice(common).join('/')]));
}

// how many names at the end of both paths are equal.
function sharedEnd(a: string[], b: string[]) {
  let count = 0;
  while (count < a.length && count < b.length && a[a.length - 1 - count] === b[b.length - 1 - count]) count++;
  return count;
}

export interface SourceMatch {
  wanted: string;
  // the paths that fit equally well.
  found: string[];
  // only the name of the file is the same, no folder.
  nameOnly: boolean;
}

// finds the files of the debug information in a folder of any place by the end of their paths.
export function matchSources(wanted: Iterable<string>, offered: string[]): SourceMatch[] {
  const files = offered.map(path => ({ path, parts: projectPath(path).split('/') }));
  return [...new Set(wanted)].flatMap(path => {
    const parts = projectPath(path).split('/');
    const scores = files.map(file => sharedEnd(parts, file.parts));
    const best = Math.max(0, ...scores);
    return best ? [{ wanted: path, found: files.filter((_, i) => scores[i] === best).map(file => file.path), nameOnly: best === 1 && parts.length > 1 }] : [];
  });
}
