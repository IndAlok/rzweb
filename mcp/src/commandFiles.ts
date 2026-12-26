import { stageFile } from './attachedFiles.js';
import { addFiles, projectPath, type ProjectFile } from './projectFiles.js';

interface FileSystem {
  mkdir(path: string): unknown;
  writeFile(path: string, data: Uint8Array): void;
  readFile(path: string): Uint8Array | string;
  unlink(path: string): void;
  rmdir(path: string): void;
  readdir(path: string): string[];
  stat(path: string): { mode: number; mtime: Date | number };
  utime(path: string, atime: number, mtime: number): void;
  chdir(path: string): void;
}

export interface WrittenFile {
  file: ProjectFile;
  data: Uint8Array;
}

const FOLDER = '/files';
const isFolder = (mode: number) => (mode & 0o170000) === 0o040000;
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

const namedFiles = (command: string, files: readonly ProjectFile[]) => files.filter(({ path }) => command.includes(nameOf(path)));

export const missingFilesText = (paths: string[]) =>
  `Commands cannot read ${paths.join(', ')} here. ${paths.length === 1 ? 'Its' : 'Their'} bytes are not stored, or they are more than 100 MiB.`;

// the folder in which commands run. it holds the files of the project, and what a command writes there joins them.
export class CommandFiles {
  // what the folder holds, by hash.
  private readonly known = new Map<string, string>();
  private used = false;

  constructor(private readonly fs: FileSystem) {
    try {
      fs.mkdir(FOLDER);
    } catch { /* an earlier session made it */ }
    fs.chdir(FOLDER);
  }

  // the bytes are read once a command names one of the files or lists the folder. gives the named ones that have none here.
  async place(command: string, files: readonly ProjectFile[], read: (hash: string) => Promise<Uint8Array | undefined>) {
    this.used ||= /\b(?:ls|cd)\b/.test(command) || namedFiles(command, files).length > 0;
    if (!this.used) return [];
    const missing: string[] = [];
    for (const path of [...this.known.keys()]) {
      if (files.some(file => file.path === path)) continue;
      this.remove(path);
      this.known.delete(path);
    }
    for (const { path, sha256 } of files) {
      if (this.known.get(path) === sha256) continue;
      const data = await read(sha256);
      if (!data) {
        missing.push(path);
        continue;
      }
      stageFile(this.fs, { path: FOLDER + '/' + path, data });
      this.keep(path, sha256);
    }
    return namedFiles(command, files).map(({ path }) => path).filter(path => missing.includes(path));
  }

  // the list of files after a command wrote or removed some of them, nothing when it did not.
  async take(files: readonly ProjectFile[], hash: (data: Uint8Array) => Promise<string>) {
    const found = new Set<string>();
    const written: WrittenFile[] = [];
    const look = async (folder: string) => {
      for (const name of this.fs.readdir(FOLDER + folder)) {
        if (name === '.' || name === '..') continue;
        const place = folder + '/' + name;
        const { mode, mtime } = this.fs.stat(FOLDER + place);
        if (isFolder(mode)) {
          await look(place);
          continue;
        }
        const path = place.slice(1);
        found.add(path);
        if (this.known.has(path) && !Number(mtime)) continue;
        const data = this.fs.readFile(FOLDER + place) as Uint8Array;
        const sha256 = await hash(data);
        if (this.known.get(path) !== sha256) {
          written.push({ data, file: { path: projectPath(path), role: 'other', sha256, size: data.length, addedAt: Date.now() } });
        }
        this.keep(path, sha256);
      }
    };
    await look('');
    const removed = [...this.known.keys()].filter(path => !found.has(path));
    for (const path of removed) this.known.delete(path);
    if (!written.length && !removed.length) return undefined;
    return { files: addFiles(files.filter(({ path }) => !removed.includes(path)), written.map(({ file }) => file)), written };
  }

  clear() {
    for (const path of this.known.keys()) this.remove(path);
    this.known.clear();
    this.used = false;
    this.fs.chdir(FOLDER);
  }

  // a later write sets a time again.
  private keep(path: string, sha256: string) {
    this.fs.utime(FOLDER + '/' + path, 0, 0);
    this.known.set(path, sha256);
  }

  private remove(path: string) {
    try {
      this.fs.unlink(FOLDER + '/' + path);
      for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) this.fs.rmdir(FOLDER + '/' + path.slice(0, end));
    } catch { /* a command removed it, or its folder holds others */ }
  }
}
