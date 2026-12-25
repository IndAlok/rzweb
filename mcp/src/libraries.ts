import { address64, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { projectPath, type ProjectFile } from './projectFiles.js';
import { parseRecords } from './records.js';

type Run = (command: string) => string;

// what a library offers, with the base that its own addresses count from.
export interface LibraryExports {
  base: string | null;
  // a library can keep an older version of a function under the same name.
  exports: Map<string, { address: string; version?: string }[]>;
}

export interface LinkedLibrary extends LibraryExports {
  file: ProjectFile;
  // where the linked project has the library, when that is another base.
  loadBase?: string;
}

export interface Provider {
  file: ProjectFile;
  address: string;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

// the file that a project has for a library of this name. its hash says which one it is.
export function libraryFile<File extends ProjectFile>(files: File[], name: string) {
  const libraries = files.filter(({ role }) => role === 'library');
  return libraries.find(({ path }) => path === projectPath(name)) ?? libraries.find(({ path }) => nameOf(path) === nameOf(projectPath(name)));
}

// the versions of the symbols of an elf file, by their number in its table.
export function readVersions(run: Run) {
  const { versym = [] } = parseNativeJson(run('iVj') || '{}') as { versym?: { entries: { idx: number; value: string }[] }[] };
  return new Map(versym.flatMap(({ entries }) => entries).flatMap(({ idx, value }) => {
    const version = /^\d+ \(([^*].*)\)$/.exec(value)?.[1];
    return version ? [[idx, version] as const] : [];
  }));
}

export function readExports(run: Run): LibraryExports {
  const [{ baddr }] = parseRecords('iIj', run('iIj')) as { baddr?: Address }[];
  // iEj leaves out the weak symbols, which a program can import too.
  const rows = parseRecords('isj', run('isj')) as { name: string; vaddr: Address; ordinal: number; bind: string; is_imported: boolean }[];
  const versions = readVersions(run);
  const exports: LibraryExports['exports'] = new Map();
  for (const { name, vaddr, ordinal, bind, is_imported } of rows) if (bind !== 'LOCAL' && !is_imported) exports.set(name, [...exports.get(name) ?? [], { address: address64(vaddr)!, version: versions.get(ordinal) }]);
  return { base: address64(baddr), exports };
}

// the loader takes a name from the first needed library that has it. a windows import names its library.
export function findProvider({ name, libname, ordinal }: { name: string; libname?: string; ordinal?: number }, linked: LinkedLibrary[], versions: ReadonlyMap<number, string>): Provider | null {
  const wanted = ordinal === undefined ? undefined : versions.get(ordinal);
  for (const { file, base, exports, loadBase } of linked) {
    const offered = !libname || nameOf(file.path) === nameOf(libname) ? exports.get(name) ?? [] : [];
    // a library without the wanted version still has the function when there is only one.
    const only = !wanted || offered.every(({ address }) => address === offered[0].address) ? offered[offered.length - 1] : undefined;
    const at = (offered.find(({ version }) => wanted && version === wanted) ?? only)?.address;
    if (at) return { file, address: loadBase && base ? address64(String(BigInt(at) - BigInt(base) + BigInt(loadBase)))! : at };
  }
  return null;
}
