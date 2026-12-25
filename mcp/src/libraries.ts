import { address64, type Address } from './location.js';
import { projectPath, type ProjectFile } from './projectFiles.js';
import { parseRecords } from './records.js';

type Run = (command: string) => string;

// what a library offers, with the base that its own addresses count from.
export interface LibraryExports {
  base: string | null;
  exports: Map<string, string>;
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
export const libraryFile = <File extends ProjectFile>(files: File[], name: string) =>
  files.find(({ role, path }) => role === 'library' && nameOf(path) === nameOf(projectPath(name)));

export function readExports(run: Run): LibraryExports {
  const [{ baddr }] = parseRecords('iIj', run('iIj')) as { baddr?: Address }[];
  const rows = parseRecords('iEj', run('iEj')) as { name: string; vaddr: Address }[];
  return { base: address64(baddr), exports: new Map(rows.map(({ name, vaddr }) => [name, address64(vaddr)!])) };
}

// the loader takes a name from the first needed library that has it. a windows import names its library.
export function findProvider({ name, libname }: { name: string; libname?: string }, linked: LinkedLibrary[]): Provider | null {
  for (const { file, base, exports, loadBase } of linked) {
    const at = !libname || nameOf(file.path) === nameOf(libname) ? exports.get(name) : undefined;
    if (at) return { file, address: loadBase && base ? address64(String(BigInt(at) - BigInt(base) + BigInt(loadBase)))! : at };
  }
  return null;
}
