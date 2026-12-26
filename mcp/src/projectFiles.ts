import { cleanName } from './names.js';
import { checkPackInfo, type PackInfo } from './referenceData.js';
import { longestDevice } from './svd.js';
import { ToolError } from './toolError.js';

export const fileRoles = ['library', 'debug', 'source', 'data', 'other'] as const;
export type FileRole = typeof fileRoles[number];

// a file beside the program of a project. its bytes are stored once, under their hash.
export interface ProjectFile {
  path: string;
  role: FileRole;
  sha256: string;
  size: number;
  addedAt: number;
  // the project in which a library is analyzed.
  projectId?: string;
  // of a debug file that came after other work. an analysis takes its names and types only in a new project.
  late?: true;
  // of reference data that came as a pack.
  pack?: PackInfo;
  // how many signature files it holds.
  signatures?: number;
  // how many places the signatures of the file matched.
  matched?: number;
  // the microcontroller whose registers the file describes.
  device?: string;
  // how many registers were loaded from it.
  registers?: number;
}

const fileLimit = 2000;
const pathLimit = 1024;

// one spelling for the paths of all systems. it names a file inside the project, never one of the host.
export function projectPath(path: string) {
  const parts: string[] = [];
  for (const part of path.split(/[\\/]+/)) {
    const name = cleanName(part);
    if (name === '..') parts.pop();
    else if (name && name !== '.') parts.push(name);
  }
  return parts.join('/');
}

const isHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

// for a list that was read from a project.
export function checkFiles(value: unknown): ProjectFile[] {
  const files = value as ProjectFile[];
  if (!Array.isArray(files) || files.length > fileLimit) throw new Error('Invalid list of files.');
  const paths = new Set<string>();
  return files.map(({ path, role, sha256, size, addedAt, projectId, late, pack, signatures, matched, device, registers }) => {
    if (typeof path !== 'string' || !path || path.length > pathLimit || path !== projectPath(path) || paths.has(path) || !isHash(sha256) ||
        !isCount(size) || !isCount(addedAt) || (projectId !== undefined && typeof projectId !== 'string') || (late !== undefined && late !== true) ||
        (device !== undefined && (typeof device !== 'string' || device.length > longestDevice)) || [signatures, matched, registers].some(count => count !== undefined && !isCount(count))) {
      throw new Error('Invalid file entry.');
    }
    paths.add(path);
    // a newer version can know more roles.
    return { path, role: fileRoles.includes(role) ? role : 'other', sha256, size, addedAt, ...(projectId !== undefined && { projectId }), ...(late && { late }),
      ...(pack !== undefined && { pack: checkPackInfo(pack) }), ...(signatures !== undefined && { signatures }),
      ...(matched !== undefined && { matched }), ...(device !== undefined && { device }), ...(registers !== undefined && { registers }) };
  });
}

// a program has one debug file.
export const debugFile = <File extends ProjectFile>(files: File[]) => files.find(({ role }) => role === 'debug');

export const afterWork = (files: ProjectFile[]) => files.map(file => file.role === 'debug' ? { ...file, late: true as const } : file);
export const withoutWork = (files: ProjectFile[]) => files.map(({ late: _late, ...file }) => file);

// a file with the same path is replaced, and so is the last debug file.
export function addFiles(files: ProjectFile[], added: ProjectFile[]) {
  const byPath = new Map<string, ProjectFile>();
  for (const file of added) {
    if (!file.path) throw new ToolError('invalid-path', 'A file needs a name in the project.');
    if (file.path.length > pathLimit) throw new ToolError('invalid-path', `The path of a file in a project can have up to ${pathLimit.toLocaleString('en')} characters.`);
    const other = byPath.get(file.path);
    if (other && other.sha256 !== file.sha256) throw new ToolError('invalid-argument', `Two of these files are called ${file.path}. A project keeps one file under each name.`);
    byPath.set(file.path, other ?? file);
  }
  const once = [...byPath.values()];
  const [debug, second] = once.filter(({ role }) => role === 'debug');
  if (second) throw new ToolError('invalid-argument', `${debug.path} and ${second.path} are both debug files of this program. A project keeps one, so add only the one that you need.`);
  const next = [...files.filter(({ path, role }) => !byPath.has(path) && !(debug && role === 'debug')), ...once];
  if (next.length > fileLimit) throw new ToolError('too-large', `A project can list up to ${fileLimit.toLocaleString('en')} files.`);
  return next;
}

export function removeFile(files: ProjectFile[], path: string) {
  const next = files.filter(file => file.path !== path);
  if (next.length === files.length) throw new ToolError('not-found', `This project has no file ${path}.`);
  return next;
}
