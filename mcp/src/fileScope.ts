import fs from 'node:fs/promises';
import path from 'node:path';
import { ToolError } from './toolError.js';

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

// the path to use for a file that a client named.
export async function permittedPath(file: string, folders?: string[]): Promise<string> {
  if (!folders) return file;
  const target = await resolved(path.resolve(file));
  if (folders.some(folder => holds(folder, target))) return target;
  throw new ToolError('not-permitted', 'This server only uses files in ' + folders.join(' and ') + '.');
}
