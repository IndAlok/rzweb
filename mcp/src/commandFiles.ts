import { makeFolders, stageFile } from './attachedFiles.js';
import { shownName } from './names.js';
import { putPlugins, type PluginFile } from './ownPlugins.js';
import { addFiles, projectPath, type ProjectFile } from './projectFiles.js';
import { reasonOf } from './toolError.js';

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
  chmod(path: string, mode: number): void;
}

export interface WrittenFile {
  file: ProjectFile;
  data: Uint8Array;
}

const FOLDER = '/files';
// where the hosts and a command can write. a debug file lies where rizin looks for it.
const OPEN = [FOLDER, '/work', '/tmp', '/home/web_user', '/usr/lib/debug'];
const isFolder = (mode: number) => (mode & 0o170000) === 0o040000;
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

const namedFiles = (command: string, files: readonly ProjectFile[]) => files.filter(({ path }) => command.includes(nameOf(path)));

// what the folder holds at once.
export const folderBytes = 512 * 1024 * 1024;

export const missingFilesText = (paths: string[]) =>
  `Commands cannot read ${paths.join(', ')} here. ${paths.length === 1 ? 'Its' : 'Their'} bytes are not stored, or they are too large. A file can have 100 MiB here, all together 512 MiB.`;

// the folder in which commands run. it holds the files of the project, and what a command writes there joins them.
export class CommandFiles {
  // what the folder holds.
  private readonly known = new Map<string, { sha256: string; size: number }>();
  private used = false;

  constructor(private readonly fs: FileSystem, private readonly plugins: readonly PluginFile[] = []) {
    for (const folder of OPEN) makeFolders(fs, folder);
    for (const folder of ['/usr', '/home']) this.protect(folder);
    fs.chmod('/', 0o555);
    this.clear();
    putPlugins(fs, plugins);
  }

  // the bytes are read once a command names one of the files or lists the folder. when all are too many, only the named ones are here.
  // missing are the named ones that have no bytes here, the note is for a list that is not complete.
  async place(command: string, files: readonly ProjectFile[], read: (hash: string) => Promise<Uint8Array | undefined>) {
    const lists = /\b(?:ls|cd)\b/.test(command);
    const named = namedFiles(command, files);
    this.used ||= lists || named.length > 0;
    const missing: string[] = [];
    if (!this.used) return { missing };
    const fits = files.reduce((sum, { size }) => sum + size, 0) <= folderBytes;
    const wanted = fits ? files : named;
    for (const path of [...this.known.keys()]) {
      if (wanted.some(file => file.path === path)) continue;
      this.remove(path);
      this.known.delete(path);
    }
    let held = [...this.known.values()].reduce((sum, { size }) => sum + size, 0);
    for (const { path, sha256 } of wanted) {
      const known = this.known.get(path);
      if (known?.sha256 === sha256) continue;
      held -= known?.size ?? 0;
      // the size in the list comes from the project, so the bytes count.
      const data = held > folderBytes ? undefined : await read(sha256);
      held += data?.length ?? 0;
      if (!data || held > folderBytes) {
        missing.push(path);
        continue;
      }
      stageFile(this.fs, { path: FOLDER + '/' + path, data });
      this.keep(path, sha256, data.length);
    }
    return {
      missing: named.map(({ path }) => path).filter(path => missing.includes(path)),
      note: lists && !fits ? 'The files of this project have more than 512 MiB together. Commands see only those that they name.' : undefined,
    };
  }

  // the list of files after a command wrote or removed some of them, nothing when it did not. a file that a project cannot list goes, with the reason.
  async take(files: readonly ProjectFile[], hash: (data: Uint8Array) => Promise<string>) {
    const found = new Set<string>();
    const changed: (WrittenFile & { place: string })[] = [];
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
        if (this.known.get(path)?.sha256 !== sha256) {
          const file: ProjectFile = { path: projectPath(path), role: 'other', sha256, size: data.length, addedAt: Date.now() };
          changed.push({ place, data, file });
        }
        this.keep(path, sha256, data.length);
      }
    };
    await look('');
    const removed = [...this.known.keys()].filter(path => !found.has(path));
    for (const path of removed) this.known.delete(path);
    if (!changed.length && !removed.length) return undefined;
    const rest = files.filter(({ path }) => !removed.includes(path));
    const written: WrittenFile[] = [];
    const refused: string[] = [];
    for (const { place, data, file } of changed) {
      try {
        addFiles(rest, [...written.map(({ file }) => file), file]);
        written.push({ data, file });
      } catch (error) {
        refused.push(`${shownName(nameOf(place))} was not kept. ${reasonOf(error)}`);
        this.known.delete(place.slice(1));
        this.fs.unlink(FOLDER + place);
      }
    }
    return { files: addFiles(rest, written.map(({ file }) => file)), written, refused };
  }

  // also what a stopped command left.
  clear() {
    this.fs.chdir(FOLDER);
    this.empty(FOLDER);
    this.known.clear();
    this.used = false;
  }

  // after the project was closed. the engine goes on with another one, which gets nothing of what a command wrote, only the plugins again.
  close() {
    this.clear();
    for (const folder of OPEN) this.empty(folder);
    putPlugins(this.fs, this.plugins);
  }

  // all projects read the data of the engine, so no command changes it. a person may not write there on a computer either.
  private protect(folder: string) {
    if (OPEN.includes(folder)) return;
    for (const name of this.fs.readdir(folder)) {
      if (name === '.' || name === '..') continue;
      const path = folder + '/' + name;
      if (isFolder(this.fs.stat(path).mode)) this.protect(path);
      else this.fs.chmod(path, 0o444);
    }
    this.fs.chmod(folder, 0o555);
  }

  private empty(folder: string) {
    for (const name of this.fs.readdir(folder)) {
      if (name === '.' || name === '..') continue;
      const path = folder + '/' + name;
      if (isFolder(this.fs.stat(path).mode)) {
        this.empty(path);
        this.fs.rmdir(path);
      } else this.fs.unlink(path);
    }
  }

  // a later write sets a time again.
  private keep(path: string, sha256: string, size: number) {
    this.fs.utime(FOLDER + '/' + path, 0, 0);
    this.known.set(path, { sha256, size });
  }

  private remove(path: string) {
    try {
      this.fs.unlink(FOLDER + '/' + path);
      for (let end = path.lastIndexOf('/'); end > 0; end = path.lastIndexOf('/', end - 1)) this.fs.rmdir(FOLDER + '/' + path.slice(0, end));
    } catch { /* a command removed it, or its folder holds others */ }
  }
}
