import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Archive, Row, Step } from './containers/archive.js';
import { formatOf } from './containers/formats.js';
import { Levels } from './containers/levels.js';
import { diskSource, type DiskSource } from './diskSource.js';
import { ToolError } from './toolError.js';

// takes a step of long work again and again until it is done. it stops by throwing.
export type Drive = <T>(work: Generator<undefined, T, void>, name: string) => Promise<T>;

// the files inside a file. the one that was asked for last stays open, so that a client can go through its pages.
export class Members {
  private known?: { key: string; source: DiskSource; levels: Levels; hash?: string };

  close() {
    this.known?.source.close();
    this.known = undefined;
  }

  // the hash of the file that was opened last.
  async hash(file: string, stopped: () => boolean) {
    const { known } = this;
    if (known?.hash) return known.hash;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 })) {
      if (stopped()) throw new ToolError('cancelled', 'Stopped.');
      hash.update(chunk as Uint8Array);
    }
    const digest = hash.digest('hex');
    if (known) known.hash = digest;
    return digest;
  }

  private async read(file: string) {
    const { size, mtimeMs } = await fs.stat(file);
    const key = JSON.stringify([file, size, mtimeMs]);
    if (this.known?.key !== key) {
      this.close();
      const source = diskSource(file);
      this.known = { key, source, levels: new Levels(source, path.basename(file)) };
    }
    return this.known!;
  }

  async format(file: string) {
    return formatOf((await this.read(file)).source);
  }

  // undefined when the file is no container. each step enters a file in the one before.
  // with `search`, or steps into it, known files are looked for in any other.
  async open(file: string, steps: Step[], drive: Drive, search?: boolean): Promise<Archive | undefined> {
    const archive = await drive((await this.read(file)).levels.at(steps, search), 'Unpacking the file');
    if (archive) await drive(archive.list(), 'Reading the list of files');
    return archive;
  }
}

export const memberRow = ({ index, name, size, link, closed, kind }: Row) =>
  ({ index, name, size, link, type: kind?.name, program: kind?.program, container: kind?.container ? true : undefined, closed: closed ?? kind?.damaged });
