import { address64 } from './location.js';
import { parseNativeJson } from './nativeJson.js';

type Run = (command: string) => string;

function rows(run: Run, command: string): Record<string, unknown>[] {
  const value = parseNativeJson(run(command));
  return Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : [];
}

// the browser names an open file by its hash, and rizin saves that name with the project.
export function savedHere(rzdb: Uint8Array, hash: string) {
  const [, prefix] = /^raw=\/work\/([0-9a-f]{16})-/m.exec(new TextDecoder().decode(rzdb)) ?? [];
  if (prefix && !hash.startsWith(prefix)) throw new Error('This project was saved from another file. Open its own binary first.');
  return Boolean(prefix);
}

export function fileLayout(run: Run) {
  return new Set(rows(run, 'flj')
    .filter(row => /^(section|segment|entry)/.test(String(row.name)))
    .map(row => row.name + '@' + address64(row.offset)));
}

// rizin itself stores no file hash, so compare what the loader and the analysis found.
export function checkProjectFile(run: Run, layout: Set<string>) {
  const described = [...fileLayout(run)];
  const unknown = described.filter(flag => !layout.has(flag));
  const maps = rows(run, 'omlj').flatMap(row => {
    const from = address64(row.from);
    const to = address64(row.to);
    return from && to ? [[BigInt(from), BigInt(to)]] : [];
  });
  const functions = rows(run, 'aflj').flatMap(row => address64(row.offset) ?? []).map(BigInt);
  const outside = functions.filter(at => !maps.some(([from, to]) => at >= from && at < to));
  if (unknown.length * 2 > described.length || outside.length * 2 > functions.length) {
    throw new Error('This project describes addresses that the open file does not have. Open its own binary first.');
  }
}
