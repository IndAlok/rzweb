import { addressValue, type Address } from './location.js';
import { projectPath } from './projectFiles.js';

export interface SourceLine {
  file: string;
  line: number;
}

type Row = Partial<SourceLine> & { addr: unknown };

export interface LineSample {
  address: Address;
  at: SourceLine | null;
}

// each address belongs to its first line. a file's end of code has none.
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

export const lineStarts = (rows: unknown[]) =>
  new Map(lineSamples(rows).flatMap(({ address, at }) => at ? [[address, at] as const] : []));

export function lineAt(samples: LineSample[], address: Address): SourceLine | null {
  let best = { from: -1n, at: null as SourceLine | null };
  for (const { address: start, at } of samples) {
    const from = BigInt(start);
    if (from <= BigInt(address) && from > best.from) best = { from, at };
  }
  return best.at;
}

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

// drop the common folder, keep what tells equal names apart.
export function shortPaths(paths: Iterable<string>) {
  const all = [...new Set(paths)];
  const folders = all.map(path => path.split(/[\\/]/).slice(0, -1));
  let common = 0;
  while (folders.length && common < folders[0].length && folders.every(folder => folder[common] === folders[0][common])) common++;
  return new Map(all.map(path => [path, path.split(/[\\/]/).slice(common).join('/')]));
}

function sharedEnd(a: string[], b: string[]) {
  let count = 0;
  while (count < a.length && count < b.length && a[a.length - 1 - count] === b[b.length - 1 - count]) count++;
  return count;
}

export interface SourceMatch {
  wanted: string;
  found: string[];
  nameOnly: boolean;
}

export function matchSources(wanted: Iterable<string>, offered: string[]): SourceMatch[] {
  const files = offered.map(path => ({ path, parts: projectPath(path).split('/') }));
  return [...new Set(wanted)].flatMap(path => {
    const parts = projectPath(path).split('/');
    const scores = files.map(file => sharedEnd(parts, file.parts));
    const best = Math.max(0, ...scores);
    return best ? [{ wanted: path, found: files.filter((_, i) => scores[i] === best).map(file => file.path), nameOnly: best === 1 && parts.length > 1 }] : [];
  });
}
