import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { move } from '../move.js';
import { ToolError } from '../toolError.js';
import { mebibytes } from './space.js';

export interface SharedLimits {
  one: number;
  all: number;
  reserve: number;
}

export const sharedDays = [1, 7, 30];

const hash = (text: string) => createHash('sha256').update(text).digest();
const sum = (sizes: Iterable<number>) => [...sizes].reduce((total, size) => total + size, 0);
const day = 24 * 3_600_000;
const headSize = 8 + 32;

const gone = () => new ToolError('not-found', 'This link has ended, or its owner deleted it.');

// browser-encrypted projects. their keys stay in the links and never get here.
export class SharedProjects {
  private readonly folder: string;
  private readonly arriving = new Map<string, number>();
  private checked: Promise<unknown> = Promise.resolve();

  constructor(store: string, private readonly limits: SharedLimits) {
    this.folder = path.join(store, 'links');
    mkdirSync(this.folder, { recursive: true, mode: 0o700 });
  }

  private place(id: string) {
    return path.join(this.folder, hash(id).toString('hex'));
  }

  async add(days: number, size: number, content: AsyncIterable<Uint8Array>) {
    const { one } = this.limits;
    if (!sharedDays.includes(days)) throw new ToolError('invalid-argument', 'A link lasts 1, 7 or 30 days.');
    if (!size) throw new ToolError('invalid-argument', 'This request has no project.');
    if (size > one) throw new ToolError('too-large', `A shared project can have up to ${mebibytes(one)}. This one has ${mebibytes(size)}.`);
    const id = randomBytes(16).toString('base64url');
    const place = this.place(id);
    await this.takeRoom(path.basename(place), size);
    try {
      const [remove, until] = [randomBytes(32).toString('base64url'), Date.now() + days * day];
      const head = Buffer.alloc(headSize);
      head.writeDoubleBE(until);
      hash(remove).copy(head, 8);
      const temporary = place + '.tmp';
      const file = await fs.open(temporary, 'wx', 0o600);
      try {
        let written = 0;
        try {
          await file.write(head);
          for await (const chunk of content) {
            await file.write(chunk);
            written += chunk.length;
          }
          await file.sync();
        } finally {
          await file.close();
        }
        if (written !== size) throw new ToolError('cancelled', 'The project did not arrive completely.');
        await move(temporary, place);
      } finally {
        await fs.rm(temporary, { force: true });
      }
      return { id, remove, until: new Date(until).toISOString() };
    } finally {
      this.arriving.delete(path.basename(place));
    }
  }

  // one check at a time. an arriving project counts its full size, never its file, which grows and is renamed.
  private takeRoom(name: string, size: number) {
    const check = this.checked.then(async () => {
      const { all, reserve } = this.limits;
      const arriving = new Map(this.arriving).set(name, size);
      const files = (await fs.readdir(this.folder)).filter(file => !arriving.has(path.parse(file).name));
      const stored = await Promise.all(files.map(file => fs.stat(path.join(this.folder, file)).then(({ size }) => size, () => 0)));
      const { bavail, bsize } = await fs.statfs(this.folder);
      const coming = sum(arriving.values());
      if (sum(stored) + coming > all || bavail * bsize - coming < reserve) {
        throw new ToolError('storage-full', 'The server has no room for more shared projects at the moment. Try again later, or save the project to a file and send that.');
      }
      this.arriving.set(name, size);
    });
    this.checked = check.catch(() => {});
    return check;
  }

  async read(id: string) {
    const file = await fs.open(this.place(id)).catch(() => { throw gone(); });
    try {
      const head = Buffer.alloc(8);
      await file.read(head, 0, 8, 0);
      const until = head.readDoubleBE();
      if (until <= Date.now()) throw gone();
      const { size } = await file.stat();
      return { until: new Date(until), size: size - headSize, data: file.createReadStream({ start: headSize }) };
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  async remove(id: string, word: string) {
    const place = this.place(id);
    const file = await fs.open(place).catch(() => { throw gone(); });
    const head = Buffer.alloc(headSize);
    try {
      await file.read(head, 0, headSize, 0);
    } finally {
      await file.close();
    }
    if (!timingSafeEqual(head.subarray(8), hash(word))) throw new ToolError('not-permitted', 'Only the browser that made this link can delete it.');
    await fs.rm(place, { force: true });
  }

  async sweep(now = Date.now()) {
    let deleted = 0;
    for (const name of await fs.readdir(this.folder)) {
      const place = path.join(this.folder, name);
      const head = Buffer.alloc(8);
      const file = await fs.open(place).catch(() => null);
      if (!file) continue;
      const { mtimeMs } = await file.stat();
      await file.read(head, 0, 8, 0).finally(() => file.close());
      if (name.endsWith('.tmp') ? now - mtimeMs < 3_600_000 : head.readDoubleBE() > now) continue;
      await fs.rm(place, { force: true });
      deleted++;
    }
    return deleted;
  }
}
