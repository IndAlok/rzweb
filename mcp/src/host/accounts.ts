import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Rights } from '../server.js';
import { isHeld, move } from '../move.js';
import { atomicWrite } from '../store.js';
import { ToolError } from '../toolError.js';
import { missing, type Space } from './space.js';

const hour = 3_600_000;

export const noRights: Rights = { write: false, raw: false };

// folder names derive from the key, which is never written down.
export class Accounts {
  private readonly folder: string;
  private readonly removed: string;
  private readonly secret: Buffer;
  private readonly seen = new Map<string, number>();

  constructor(store: string, private readonly room: Omit<Space, 'folder' | 'key'>, readonly idleDays: number, private readonly emptyDays: number) {
    mkdirSync(store, { recursive: true, mode: 0o700 });
    const root = realpathSync(store);
    this.folder = path.join(root, 'accounts');
    this.removed = path.join(root, 'removed');
    for (const folder of [this.folder, this.removed]) mkdirSync(folder, { recursive: true, mode: 0o700 });
    this.secret = serverSecret(path.join(root, 'secret'));
  }

  // lets the server recognize what it handed out. nothing is encrypted with it.
  mark(use: string, text: string) {
    return createHmac('sha256', this.secret).update(use + '\0' + text).digest('base64url').slice(0, 32);
  }

  home(id: string) {
    return path.join(this.folder, id);
  }

  space(id: string, key: Uint8Array): Space {
    return { ...this.room, folder: this.home(id), key };
  }

  exists(id: string) {
    return fs.access(this.home(id)).then(() => true, () => false);
  }

  async create(id: string) {
    // recursive would fail if the folder is removed at the same moment.
    await fs.mkdir(this.home(id), { mode: 0o700 }).catch(error => { if ((error as { code?: string }).code !== 'EEXIST') throw error; });
    await this.use(id);
  }

  async use(id: string) {
    const now = Date.now();
    if (now - (this.seen.get(id) ?? 0) < hour / 6) return;
    if (this.seen.size > 10_000) this.seen.clear();
    const mark = path.join(this.home(id), 'used');
    try {
      await fs.utimes(mark, now / 1000, now / 1000);
    } catch (error) {
      if (!missing(error)) throw error;
      try {
        await fs.writeFile(mark, '', { mode: 0o600 });
      } catch (error) {
        if (missing(error)) return;
        throw error;
      }
    }
    this.seen.set(id, now);
  }

  async goesAt(id: string) {
    const home = this.home(id);
    const used = await fs.stat(path.join(home, 'used')).catch(() => fs.stat(home)).catch(error => { if (missing(error)) return null; throw error; });
    if (!used) return undefined;
    const stored = await fs.access(path.join(home, 'files')).then(() => true, () => false);
    return used.mtimeMs + (stored ? this.idleDays : Math.min(this.idleDays, this.emptyDays)) * 24 * hour;
  }

  // apps that signed in have their own rights.
  async rights(id: string): Promise<Rights> {
    try {
      const { write, raw } = JSON.parse(await fs.readFile(path.join(this.home(id), 'rights.json'), 'utf8')) as Rights;
      return { write: write === true, raw: raw === true };
    } catch (error) {
      if (missing(error)) return noRights;
      throw error;
    }
  }

  async allow(id: string, { write, raw }: Rights) {
    await this.create(id);
    try {
      await atomicWrite(path.join(this.home(id), 'rights.json'), JSON.stringify({ write, raw }));
    } catch (error) {
      if (missing(error)) throw new ToolError('not-found', 'The account was deleted while its rights were changed.');
      throw error;
    }
  }

  async remove(id: string) {
    this.seen.delete(id);
    const home = this.home(id);
    let to = path.join(this.removed, randomUUID());
    try {
      await move(home, to, 2000);
    } catch (error) {
      if (missing(error)) return false;
      if (!isHeld(error)) throw error;
      // windows cannot move a folder with an open file in it.
      to = home;
    }
    try {
      await fs.rm(to, { recursive: true, force: true, maxRetries: 3 });
    } catch (error) {
      if (to !== home && isHeld(error)) return true;
      throw isHeld(error) || (error as { code?: string }).code === 'ENOTEMPTY' ? new ToolError('busy', 'Some files of this account are still open, so not everything was deleted. Delete it again in a minute.') : error;
    }
    return true;
  }

  async sweep(remove: (id: string) => Promise<boolean>, now = Date.now()) {
    await Promise.all((await fs.readdir(this.removed)).map(name => fs.rm(path.join(this.removed, name), { recursive: true, force: true, maxRetries: 5 })
      .catch(error => { if (!isHeld(error)) throw error; })));
    let deleted = 0;
    for (const id of await fs.readdir(this.folder)) {
      const end = await this.goesAt(id).catch(() => undefined) ?? Infinity;
      if (now >= end) {
        if (await remove(id).catch(error => { if (error instanceof ToolError) return false; throw error; })) deleted++;
      } else await removeLeftovers(this.home(id), now - hour);
    }
    return deleted;
  }
}

async function removeLeftovers(folder: string, before: number) {
  for (const row of await fs.readdir(folder, { withFileTypes: true, recursive: true }).catch(() => [])) {
    if (!row.isFile() || !row.name.endsWith('.tmp')) continue;
    const file = path.join(row.parentPath, row.name);
    const stat = await fs.stat(file).catch(() => null);
    if (stat && stat.mtimeMs < before) await fs.rm(file, { force: true });
  }
}

function serverSecret(file: string) {
  try {
    writeFileSync(file, randomBytes(32), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  const secret = readFileSync(file);
  if (secret.length !== 32) throw new Error(`${file} is damaged. Delete it to make a new one. Apps then have to sign in again.`);
  return secret;
}
