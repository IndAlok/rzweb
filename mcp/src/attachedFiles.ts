import { matchDebugFile, pdbPath, type DebugIdentity } from './debugMatch.js';
import type { FileBytes } from './fileBytes.js';
import { projectPath, type FileRole } from './projectFiles.js';
import { parseRecords } from './records.js';
import { isReferenceData, type DataFile } from './referenceData.js';
import type { RawTarget } from './target.js';

interface FileSystem {
  mkdir(path: string): unknown;
  writeFile(path: string, data: Uint8Array): void;
  unlink(path: string): void;
  rmdir(path: string): void;
}

export interface StagedFile {
  path: string;
  data: Uint8Array;
  identity: DebugIdentity;
}

// where rizin looks for the debug file while it opens the program at a path. rizin does not check that they belong together, this does.
export function debugPlace(program: FileBytes, data: Uint8Array, programPath: string): StagedFile {
  const match = matchDebugFile(program, data);
  const { source, buildId, expectedName } = match.identity;
  const [folder, name] = [programPath.slice(0, programPath.lastIndexOf('/')), nameOf(programPath)];
  const path = pdbPath(match.identity) ?? (source === 'Mach-O UUID' ? `${programPath}.dSYM/Contents/Resources/DWARF/${name}`
    : source === 'GNU build ID' ? `/usr/lib/debug/.build-id/${buildId!.slice(0, 2)}/${buildId!.slice(2)}` : `/usr/lib/debug${folder}/${expectedName}`);
  return { ...match, path };
}

export function stageFile(fs: FileSystem, { path, data }: DataFile) {
  const made: string[] = [];
  for (let end = path.indexOf('/', 1); end > 0; end = path.indexOf('/', end + 1)) {
    try {
      fs.mkdir(path.slice(0, end));
      made.push(path.slice(0, end));
    } catch { /* it exists */ }
  }
  fs.writeFile(path, data);
  return made;
}

// files that rizin sees during one call only, in a folder of their own.
export function withFiles<Result>(fs: FileSystem, files: readonly DataFile[], use: (folder: string) => Result): Result {
  const folder = '/work/data-' + crypto.randomUUID();
  const made: string[] = [];
  const written: string[] = [];
  try {
    for (const file of files) {
      const path = folder + '/' + file.path;
      made.push(...stageFile(fs, { path, data: file.data }));
      written.push(path);
    }
    return use(folder);
  } finally {
    for (const path of written) fs.unlink(path);
    for (const path of made.reverse()) fs.rmdir(path);
  }
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

// what a chosen file is to the program. reference data and a debug file prove it, for the others the program names what it needs. raw bytes name nothing.
export function roleOf(path: string, data: Uint8Array, program: FileBytes, run: (command: string) => string, target?: RawTarget): FileRole {
  if (isReferenceData(path, data)) return 'data';
  if (target) return 'other';
  try {
    matchDebugFile(program, data);
    return 'debug';
  } catch { /* another kind of file */ }
  const named = (command: 'ilj' | 'ixfj') => parseRecords(command, run(command)).some(row => nameOf(projectPath(String(row))) === nameOf(path));
  return named('ilj') ? 'library' : named('ixfj') ? 'source' : 'other';
}
