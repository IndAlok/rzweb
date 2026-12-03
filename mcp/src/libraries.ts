import { address64, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { projectPath, type ProjectFile } from './projectFiles.js';
import { parseRecords } from './records.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface LibraryExports {
  base: string | null;
  // a library can keep older versions of a function under one name.
  exports: Map<string, { address: string; version?: string }[]>;
}

export interface LinkedLibrary extends LibraryExports {
  file: ProjectFile;
  loadBase?: string;
}

export interface Provider {
  file: ProjectFile;
  address: string;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).toLowerCase();

export function libraryFile<File extends ProjectFile>(files: File[], name: string) {
  const libraries = files.filter(({ role }) => role === 'library');
  return libraries.find(({ path }) => path === projectPath(name)) ?? libraries.find(({ path }) => nameOf(path) === nameOf(projectPath(name)));
}

// two libraries can need each other, but none itself.
export function checkLibrary(program: { id?: string; hash: string }, { path, sha256, projectId }: ProjectFile) {
  if (sha256 !== program.hash && (projectId === undefined || projectId !== program.id)) return;
  throw new ToolError('invalid-argument', `This is the program itself, not its library ${path}. Choose the file of the library.`);
}

export function readVersions(run: Run) {
  const { versym = [] } = parseNativeJson(run('iVj') || '{}') as { versym?: { entries: { idx: number; value: string }[] }[] };
  return new Map(versym.flatMap(({ entries }) => entries).flatMap(({ idx, value }) => {
    const version = /^\d+ \(([^*].*)\)$/.exec(value)?.[1];
    return version ? [[idx, version] as const] : [];
  }));
}

export function readExports(run: Run): LibraryExports {
  const [{ baddr }] = parseRecords('iIj', run('iIj')) as { baddr?: Address }[];
  // iEj leaves out weak symbols, which a program can import too.
  const rows = parseRecords('isj', run('isj')) as { name: string; vaddr: Address; ordinal: number; bind: string; is_imported: boolean }[];
  const versions = readVersions(run);
  const exports: LibraryExports['exports'] = new Map();
  for (const { name, vaddr, ordinal, bind, is_imported } of rows) if (bind !== 'LOCAL' && !is_imported) exports.set(name, [...exports.get(name) ?? [], { address: address64(vaddr)!, version: versions.get(ordinal) }]);
  return { base: address64(baddr), exports };
}

// the loader takes the first needed library with the name. windows imports name theirs.
export function findProvider({ name, libname, ordinal }: { name: string; libname?: string; ordinal?: number }, linked: LinkedLibrary[], versions: ReadonlyMap<number, string>): Provider | null {
  const wanted = ordinal === undefined ? undefined : versions.get(ordinal);
  for (const { file, base, exports, loadBase } of linked) {
    const offered = !libname || nameOf(file.path) === nameOf(libname) ? exports.get(name) ?? [] : [];
    // without the wanted version, the only definition still counts.
    const only = !wanted || offered.every(({ address }) => address === offered[0].address) ? offered[offered.length - 1] : undefined;
    const at = (offered.find(({ version }) => wanted && version === wanted) ?? only)?.address;
    if (at) return { file, address: loadBase && base ? address64(String(BigInt(at) - BigInt(base) + BigInt(loadBase)))! : at };
  }
  return null;
}
