import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import type { Archive, Row, Step } from './containers/archive.js';
import { formatOf } from './containers/formats.js';
import { Levels } from './containers/levels.js';
import { CHUNK } from './fileBytes.js';
import type { ClientFile, OpenSource } from './fileScope.js';
import { ToolError } from './toolError.js';

// takes a step of long work again and again until it is done. it stops by throwing.
export type Drive = <T>(work: Generator<undefined, T, void>, name: string) => Promise<T>;

// the files inside a file. the one that was asked for last stays open, so that a client can go through its pages.
export class Members {
  private known?: { key: string; source: OpenSource; levels: Levels; hash?: string };

  close() {
    this.known?.source.close();
    this.known = undefined;
  }

  async hash(file: ClientFile, stopped: () => boolean) {
    const known = await this.read(file);
    if (known.hash) return known.hash;
    const { source } = known;
    const hash = createHash('sha256');
    const chunk = new Uint8Array(CHUNK);
    for (let at = 0; at < source.size; at += CHUNK) {
      if (stopped()) throw new ToolError('cancelled', 'Stopped.');
      const part = chunk.subarray(0, source.size - at);
      source.read(at, part);
      hash.update(part);
    }
    return known.hash = hash.digest('hex');
  }

  private async read(file: ClientFile) {
    const { size, mtimeMs } = await fs.stat(file.place);
    const key = JSON.stringify([file.place, size, mtimeMs]);
    if (this.known?.key !== key) {
      this.close();
      const source = file.source();
      this.known = { key, source, levels: new Levels(source, file.name) };
    }
    return this.known!;
  }

  async format(file: ClientFile) {
    return formatOf((await this.read(file)).source);
  }

  // undefined when the file is no container. each step enters a file in the one before.
  // with `search`, or steps into it, known files are looked for in any other.
  async open(file: ClientFile, steps: Step[], drive: Drive, search?: boolean): Promise<Archive | undefined> {
    const archive = await drive((await this.read(file)).levels.at(steps, search), 'Unpacking the file');
    if (archive) await drive(archive.list(), 'Reading the list of files');
    return archive;
  }
}

export const memberRow = ({ index, name, size, link, closed, kind }: Row) =>
  ({ index, name, size, link, type: kind?.name, program: kind?.program, container: kind?.container ? true : undefined, closed: closed ?? kind?.damaged });
