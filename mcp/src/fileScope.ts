import { constants, readlinkSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { diskSource } from './diskSource.js';
import { fileGone, type ByteSource } from './fileBytes.js';
import { checkFileName, isHeld } from './move.js';
import { atomicWrite, type FileContents } from './store.js';
import { ToolError } from './toolError.js';

// a file that a client named.
export interface ClientFile {
  // where the library takes it from.
  readonly place: string;
  // fails when its path led out of the folders by the time it was opened. only for a server with folders, on linux.
  readonly opened?: (fd: number) => void;
  readonly name: string;
  readonly size: number;
  source(): ByteSource;
}

// the files that clients name in their calls.
export interface ClientFiles {
  // the folders they are in, when only some may be used.
  readonly folders?: string[];
  open(name: string): Promise<ClientFile>;
  // fails for a name that cannot be written.
  target(name: string): Promise<string>;
  // looks at every name before it writes the first file.
  save(contents: Record<string, FileContents>, replace: boolean): Promise<void>;
}

// the folders that the owner of the server chose for its clients, links resolved.
export async function chosenFolders(folders: (string | undefined)[]): Promise<string[] | undefined> {
  if (!folders.length) return undefined;
  return Promise.all(folders.map(async folder => {
    if (!folder || folder.startsWith('--')) throw new Error('--files needs a folder.');
    const stat = await fs.stat(folder).catch(() => undefined);
    if (!stat?.isDirectory()) throw new Error('--files needs an existing folder, not ' + folder);
    return fs.realpath(folder);
  }));
}

// the end of the path may not exist yet. a link that leads nowhere cannot be resolved.
async function resolved(file: string): Promise<string> {
  try {
    return await fs.realpath(file);
  } catch (error) {
    const parent = path.dirname(file);
    if (parent === file || await fs.lstat(file).then(() => true, () => false)) throw error;
    return path.join(await resolved(parent), path.basename(file));
  }
}

export const holds = (folder: string, file: string, { relative, sep, isAbsolute } = path) => {
  const way = relative(folder, file);
  return way !== '..' && !way.startsWith('..' + sep) && !isAbsolute(way);
};

const onlyIn = (folders: string[]) => new ToolError('not-permitted', 'This server only uses files in ' + folders.join(' and ') + '.');

// somebody else can put a link in the place of a folder after its path was checked. linux tells what was opened in the end.
const checkOpened = (folders?: string[]) => folders && process.platform === 'linux' ? (fd: number) => {
  if (!folders.some(folder => holds(folder, readlinkSync('/proc/self/fd/' + fd)))) throw onlyIn(folders);
} : undefined;

// writes in the folder that was checked, whatever its path leads to meanwhile.
async function write(file: string, data: FileContents, replace: boolean, opened: ClientFile['opened']) {
  if (!opened) return atomicWrite(file, data, replace);
  const folder = await fs.open(path.dirname(file), constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    opened(folder.fd);
    await atomicWrite(`/proc/self/fd/${folder.fd}/${path.basename(file)}`, data, replace);
  } finally {
    await folder.close();
  }
}

// the path to use for a file that a client named.
async function permittedPath(file: string, folders?: string[]): Promise<string> {
  if (file.includes('\0')) throw new ToolError('invalid-path', 'A path cannot contain NUL.');
  if (!folders) return file;
  const target = await resolved(path.resolve(file));
  if (folders.some(folder => holds(folder, target))) return target;
  throw onlyIn(folders);
}

const failedWith = (error: unknown, ...codes: string[]) => error instanceof Error && 'code' in error && codes.includes(String(error.code));

export function diskFiles(folders?: string[]): ClientFiles {
  const target = (name: string) => permittedPath(name, folders);
  const opened = checkOpened(folders);
  return {
    folders,
    target,
    async open(name) {
      const place = await target(name);
      const stat = await fs.stat(place).catch(error => {
        throw failedWith(error, 'ENOENT', 'ENOTDIR') ? new ToolError('file-unavailable', `There is no file "${name}". Check the path.`) : error;
      });
      if (!stat.isFile()) throw new ToolError('invalid-path', 'Choose a file.');
      const file = path.basename(name);
      return { place, opened, name: file, size: stat.size, source: () => diskSource(place, () => fileGone(file), opened) };
    },
    async save(contents, replace) {
      const taken = () => new ToolError('file-exists', 'That file exists. Choose another path or start with --allow-write.');
      const places = await Promise.all(Object.entries(contents).map(async ([name, data]) => {
        checkFileName(path.basename(name));
        return { file: await target(name), data };
      }));
      if (!replace) for (const { file } of places) if (await fs.lstat(file).catch(() => null)) throw taken();
      for (const { file, data } of places) {
        await write(file, data, replace, opened).catch(error => {
          if (isHeld(error) || failedWith(error, 'EACCES', 'EROFS')) throw new ToolError('file-unavailable', file + ' could not be written. Another program has it open, or its folder is protected. Close it there or choose another path.');
          if (failedWith(error, 'ENOENT', 'ENOTDIR')) throw new ToolError('file-unavailable', `There is no folder "${path.dirname(file)}". Create it or choose another path.`);
          throw failedWith(error, 'EEXIST') ? taken() : error;
        });
      }
    },
  };
}
