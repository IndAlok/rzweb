import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import type { ByteSource } from '../fileBytes.js';
import { ToolError } from '../toolError.js';

// a sealed file: a salt, the length of the header, the header and the content in blocks. each part is sealed on its own with a
// key that only this file has. a part that was changed, moved, left out or cut off does not open.
const SALT = 32;
const TAG = 16;
const BLOCK = 1 << 16;
const contentStart = (header: number) => SALT + 2 + header + TAG;

const fileKey = (key: Uint8Array, salt: Uint8Array) => Buffer.from(hkdfSync('sha256', key, salt, 'rzweb file', 32));

function nonce(index: number, last: boolean) {
  const bytes = Buffer.alloc(12);
  bytes.writeUInt32BE(index, 4);
  bytes[11] = Number(last);
  return bytes;
}

function seal(key: Uint8Array, index: number, last: boolean, data: Uint8Array) {
  const cipher = createCipheriv('aes-256-gcm', key, nonce(index, last));
  return [cipher.update(data), cipher.final(), cipher.getAuthTag()];
}

function open(key: Uint8Array, index: number, last: boolean, sealed: Uint8Array) {
  const cipher = createDecipheriv('aes-256-gcm', key, nonce(index, last));
  cipher.setAuthTag(sealed.subarray(-TAG));
  const data = cipher.update(sealed.subarray(0, -TAG));
  cipher.final();
  return data;
}

export const sealedSize = (header: Uint8Array, size: number) => contentStart(header.length) + size + Math.max(1, Math.ceil(size / BLOCK)) * TAG;

// writes from the start of an empty file and tells how much content there was.
export async function writeSealed(file: FileHandle, key: Uint8Array, header: Uint8Array, content: Iterable<Uint8Array> | AsyncIterable<Uint8Array>) {
  const salt = randomBytes(SALT);
  const own = fileKey(key, salt);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(header.length);
  let waiting = [salt, length, ...seal(own, 0, false, header)];
  const block = Buffer.allocUnsafe(BLOCK);
  let used = 0;
  let index = 0;
  let size = 0;
  const finish = async (last: boolean) => {
    waiting.push(...seal(own, ++index, last, block.subarray(0, used)));
    used = 0;
    if (!last && index % 16) return;
    await file.appendFile(Buffer.concat(waiting));
    waiting = [];
  };
  for await (const chunk of content) {
    for (let at = 0; at < chunk.length;) {
      if (used === BLOCK) await finish(false);
      const part = chunk.subarray(at, at + BLOCK - used);
      block.set(part, used);
      used += part.length;
      at += part.length;
    }
    size += chunk.length;
  }
  await finish(true);
  return size;
}

// the clear side of a sealed file. reads are synchronous, like those of every source of the engine.
export class SealedFile implements ByteSource {
  readonly size: number;
  readonly header: Uint8Array;
  private readonly file: number;
  private readonly key: Uint8Array;
  private readonly start: number;
  private readonly blocks: number;
  private kept?: { index: number; data: Uint8Array };

  constructor(path: string, key: Uint8Array) {
    this.file = openSync(path, 'r');
    try {
      const sealed = fstatSync(this.file).size;
      const head = this.raw(0, Math.min(sealed, SALT + 2));
      this.key = fileKey(key, head.subarray(0, SALT));
      const length = head.length < SALT + 2 ? sealed : head.readUInt16BE(SALT);
      this.start = contentStart(length);
      const rest = sealed - this.start;
      this.blocks = Math.max(1, Math.ceil(rest / (BLOCK + TAG)));
      this.size = rest - this.blocks * TAG;
      if (this.size < 0) throw damaged();
      this.header = this.clear(0, false, SALT + 2, length + TAG);
      // the seal of the last block tells that nothing is missing at the end.
      this.block(this.blocks - 1);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  read(at: number, target: Uint8Array) {
    for (let done = 0; done < target.length;) {
      const index = Math.floor((at + done) / BLOCK);
      const from = at + done - index * BLOCK;
      const part = this.block(index).subarray(from, from + target.length - done);
      if (!part.length) throw damaged();
      target.set(part, done);
      done += part.length;
    }
  }

  bytes(from = 0, to = this.size) {
    const data = new Uint8Array(Math.max(0, Math.min(to, this.size) - from));
    // an empty file has a seal too.
    if (this.size) this.read(from, data);
    else this.block(0);
    return data;
  }

  * pieces() {
    for (let at = 0; at < this.size; at += BLOCK) yield this.bytes(at, at + BLOCK);
  }

  close() {
    closeSync(this.file);
  }

  private block(index: number) {
    if (this.kept?.index !== index) {
      const last = index === this.blocks - 1;
      const at = this.start + index * (BLOCK + TAG);
      this.kept = { index, data: this.clear(index + 1, last, at, last ? this.size - index * BLOCK + TAG : BLOCK + TAG) };
    }
    return this.kept!.data;
  }

  private clear(index: number, last: boolean, at: number, length: number) {
    const sealed = this.raw(at, length);
    try {
      return open(this.key, index, last, sealed);
    } catch {
      throw damaged();
    }
  }

  private raw(at: number, length: number) {
    const bytes = Buffer.allocUnsafe(Math.max(0, length));
    for (let done = 0; done < bytes.length;) {
      const count = readSync(this.file, bytes, done, bytes.length - done, at + done);
      if (!count) throw damaged();
      done += count;
    }
    return bytes;
  }
}

const damaged = () => new ToolError('damaged-project', 'A file of this account was changed on the disk of the server.');
