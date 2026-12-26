import { createHmac, hkdfSync, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { cached, CHUNK, FileBytes } from '../fileBytes.js';
import type { ClientFile, ClientFiles } from '../fileScope.js';
import { cleanName } from '../names.js';
import { DiskContextStore, type FileContents, type ImportPart } from '../store.js';
import { ToolError } from '../toolError.js';
import { SealedFile, sealedSize, writeSealed } from './sealed.js';

// the folder of one account and what it may hold.
export interface Space {
  folder: string;
  key: Uint8Array;
  // bytes of all files together, bytes of one file, and what has to stay free on the disk.
  limit: number;
  fileLimit: number;
  reserve: number;
}

export const mebibytes = (size: number) => (size / 2 ** 20).toFixed(size < 2 ** 20 * 10 ? 1 : 0) + ' MiB';
const maxFiles = 500;
const hidden = (key: Uint8Array, name: string) => createHmac('sha256', key).update(name).digest('hex').slice(0, 40);
const missing = (error: unknown) => error instanceof Error && 'code' in error && error.code === 'ENOENT';

// the name of the folder is all that the server keeps of a key.
export function accountOf(secret: Uint8Array) {
  const part = (use: string, length: number) => Buffer.from(hkdfSync('sha256', secret, '', 'rzweb ' + use, length));
  return { id: part('account', 16).toString('hex'), key: part('files', 32) };
}

const blocks = (size: number) => Math.ceil(size / 4096) * 4096;

// files count in whole blocks of the disk, and once when they have two names.
export async function folderSize(folder: string): Promise<number> {
  const seen = new Set<number>();
  let total = 0;
  const walk = async (at: string): Promise<void> => {
    const rows = await fs.readdir(at, { withFileTypes: true }).catch(error => { if (missing(error)) return []; throw error; });
    await Promise.all(rows.map(async row => {
      const file = path.join(at, row.name);
      if (row.isDirectory()) return walk(file);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat || seen.has(stat.ino)) return;
      seen.add(stat.ino);
      total += blocks(stat.size);
    }));
  };
  await walk(folder);
  return total;
}

type Content = Iterable<Uint8Array> | AsyncIterable<Uint8Array>;

export async function saveSealed(space: Space, ...file: [destination: string, size: number, content: Content, header?: Uint8Array]) {
  try {
    await save(space, ...file);
  } catch (error) {
    // a new account can have its place already.
    if (missing(error) && String((error as { path?: unknown }).path).startsWith(space.folder)) throw new ToolError('not-found', 'The account was deleted while this file was on its way.');
    throw error;
  }
}

// the temporary file takes its full size before the sum is made, so two writers cannot both fit into the last free part.
async function save({ folder, key, limit, reserve }: Space, destination: string, size: number, content: Content, header: Uint8Array = new Uint8Array()) {
  const temporary = destination + '.' + randomUUID() + '.tmp';
  // never the folder of the account itself: a late file must not bring a deleted one back.
  let at = folder;
  for (const name of path.relative(folder, path.dirname(destination)).split(path.sep).filter(Boolean)) {
    at = path.join(at, name);
    await fs.mkdir(at, { mode: 0o700 }).catch(error => { if ((error as { code?: string }).code !== 'EEXIST') throw error; });
  }
  // every write waits for the disk. an engine process may not call fsync.
  const file = await fs.open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_SYNC, 0o600);
  try {
    try {
      const total = sealedSize(header, size);
      await file.truncate(total);
      const replaced = await fs.stat(destination).then(stat => blocks(stat.size), () => 0);
      const used = await folderSize(folder) - replaced;
      if (used > limit) {
        throw new ToolError('storage-full', `${mebibytes(blocks(total))} do not fit. This account uses ${mebibytes(used - blocks(total) + replaced)} of ${mebibytes(limit)}. `
          + 'Delete files or projects first.');
      }
      const { bavail, bsize } = await fs.statfs(folder);
      if (bavail * bsize - total < reserve) throw full();
      if (await writeSealed(file, key, header, content) !== size) throw new Error('The file has another size than announced.');
    } finally {
      await file.close();
    }
    await fs.rename(temporary, destination);
  } catch (error) {
    throw error instanceof Error && 'code' in error && ['ENOSPC', 'EDQUOT'].includes(String(error.code)) ? full() : error;
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

const full = () => new ToolError('storage-full', 'The disk of the server is full. It takes no new files at the moment, and nothing was deleted. Try again later.');

function* piecesOf(data: FileContents) {
  for (const part of [data].flat()) {
    if (!(part instanceof FileBytes)) yield part;
    else for (let at = 0; at < part.size; at += CHUNK) yield part.slice(at, at + CHUNK);
  }
}

const sizeOf = (data: FileContents) => [data].flat().reduce((sum, part) => sum + (part instanceof FileBytes ? part.size : part.length), 0);

function using<T>(file: string, key: Uint8Array, use: (file: SealedFile) => T): T {
  const sealed = new SealedFile(file, key);
  try {
    return use(sealed);
  } finally {
    sealed.close();
  }
}

// a file out of an archive stays in memory. nothing readable may reach the disk.
async function unpacked({ size, unpack }: Extract<ImportPart, { unpack: unknown }>, limit: number, step: (done: number) => Promise<void>) {
  const fits = (count: number) => {
    if (count > limit) throw new ToolError('too-large', `This server opens files up to ${mebibytes(limit)}. This one is larger when it is unpacked.`);
  };
  fits(size ?? 0);
  let data = new Uint8Array(size ?? CHUNK);
  let done = 0;
  for (const chunk of unpack()) {
    fits(done + chunk.length);
    if (done + chunk.length > data.length) {
      const larger = new Uint8Array(Math.min(limit, Math.max(done + chunk.length, data.length * 2)));
      larger.set(data);
      data = larger;
    }
    data.set(chunk, done);
    await step(done += chunk.length);
  }
  if (size !== undefined && done !== size) throw new ToolError('open-failed', 'The archive names another size than this file has.');
  return done === data.length ? data : data.slice(0, done);
}

// stands where an upload has its name. no name can be this.
const packed = Buffer.from([0]);

// the library of one account. only one process works with it at a time.
export class SealedStore extends DiskContextStore {
  // uploaded files that become the original of a project as they are.
  private readonly uploads = new Map<string, string>();

  // the oldest automatic revisions go when the projects take more than half of the account.
  constructor(private readonly space: Space) {
    super(path.join(space.folder, 'library'), { budget: space.limit / 2 });
  }

  protected override artifactPath(hash: string) {
    return super.artifactPath(hidden(this.space.key, hash));
  }

  protected override async read(file: string) {
    return using(file, this.space.key, sealed => {
      if (!packed.equals(sealed.header)) return sealed.bytes();
      const { buffer, byteOffset, length } = inflateRawSync(sealed.bytes());
      return new Uint8Array(buffer, byteOffset, length);
    });
  }

  protected override async write(file: string, data: string | Uint8Array | FileBytes) {
    const upload = this.uploads.get(file);
    if (upload && await fs.link(upload, file).then(() => true, () => false)) return;
    if (data instanceof FileBytes) return saveSealed(this.space, file, data.size, piecesOf(data));
    // the state of a project is text, and up to ten times as large as the program.
    const content = deflateRawSync(data, { level: 1 });
    await saveSealed(this.space, file, content.length, [content], packed);
  }

  // it is sealed on the disk, so it is opened whole.
  protected override async openLarge(file: string) {
    return FileBytes.of(await this.read(file));
  }

  override async importFile<T>(
    place: string, part: ImportPart, step: (done: number) => Promise<void>, use: (data: FileBytes, hash: string) => Promise<T>,
  ): Promise<T> {
    const { data, whole } = 'unpack' in part ? { data: await unpacked(part, this.space.fileLimit, step), whole: false }
      : using(place, this.space.key, file => ({ data: file.bytes(part.offset, part.offset + part.size), whole: part.size === file.size }));
    await step(data.length);
    const hash = await this.hashBytes(data);
    const artifact = this.artifactPath(hash);
    if (whole) this.uploads.set(artifact, place);
    try {
      return await use(FileBytes.of(data), hash);
    } finally {
      this.uploads.delete(artifact);
    }
  }
}

export interface HostedFile {
  name: string;
  size: number;
  changed: number;
}

export function fileName(name: string): string {
  const clean = cleanName(name).normalize();
  if (!clean || clean === '.' || clean === '..') throw new ToolError('invalid-name', 'A file needs a name.');
  if (/[\\/]/.test(clean)) {
    throw new ToolError('invalid-path', 'This server cannot see the disk of its clients. Send the file with file_upload_link and give its name without folders.');
  }
  return clean;
}

const unknown = () => new ToolError('file-unavailable', 'No file has this name. file_list shows the files of this account.');

// the files that an account sent or exported.
export class AccountFiles implements ClientFiles {
  constructor(private readonly space: Space) {}

  private get folder() {
    return path.join(this.space.folder, 'files');
  }

  async target(name: string) {
    return path.join(this.folder, hidden(this.space.key, fileName(name)));
  }

  // the caller closes it.
  async read(name: string) {
    try {
      return new SealedFile(await this.target(name), this.space.key);
    } catch (error) {
      throw missing(error) ? unknown() : error;
    }
  }

  async about(name: string) {
    const file = await this.read(name);
    file.close();
    return { name: fileName(name), size: file.size };
  }

  async open(name: string): Promise<ClientFile> {
    const place = await this.target(name);
    const source = () => {
      const file = new SealedFile(place, this.space.key);
      return { ...cached(file, 1 << 16), close: () => file.close() };
    };
    return { ...await this.about(name), place, source };
  }

  async list() {
    const files: HostedFile[] = [];
    let damaged = 0;
    for (const name of await this.names()) {
      const file = path.join(this.folder, name);
      try {
        const { mtimeMs } = await fs.stat(file);
        files.push(using(file, this.space.key, ({ header, size }) => ({ name: new TextDecoder().decode(header), size, changed: mtimeMs })));
      } catch (error) {
        if (!missing(error)) damaged++;
      }
    }
    return { files: files.sort((a, b) => b.changed - a.changed), damaged };
  }

  private async names() {
    const names = await fs.readdir(this.folder).catch(error => { if (missing(error)) return []; throw error; });
    return names.filter(name => !name.endsWith('.tmp'));
  }

  // size is known before the first byte. a file is there completely or not at all.
  async put(name: string, size: number, content: Content, replace = true) {
    const { fileLimit } = this.space;
    const clean = fileName(name);
    if (size > fileLimit) throw new ToolError('too-large', `A file can have up to ${mebibytes(fileLimit)}. This one has ${mebibytes(size)}.`);
    if ((await this.names()).length >= maxFiles) throw new ToolError('storage-full', `An account can hold ${maxFiles} files. Delete some first.`);
    if (!replace) await this.isFree(clean);
    await saveSealed(this.space, await this.target(clean), size, content, new TextEncoder().encode(clean));
    return clean;
  }

  private async isFree(name: string) {
    if (await fs.stat(await this.target(name)).then(() => true, () => false)) {
      throw new ToolError('file-exists', 'A file with this name exists. Choose another name or delete it with file_delete.');
    }
  }

  async save(contents: Record<string, FileContents>, replace: boolean) {
    if (!replace) for (const name of Object.keys(contents)) await this.isFree(name);
    for (const [name, data] of Object.entries(contents)) await this.put(name, sizeOf(data), piecesOf(data));
  }

  async remove(name: string) {
    await fs.rm(await this.target(name)).catch(error => { throw missing(error) ? unknown() : error; });
  }
}
