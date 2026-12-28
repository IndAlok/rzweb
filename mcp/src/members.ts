import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import type { Archive, Step } from './containers/archive.js';
import { formatOf } from './containers/formats.js';
import { inside } from './containers/inside.js';
import { Levels } from './containers/levels.js';
import { CHUNK } from './fileBytes.js';
import type { ByteSource } from './fileBytes.js';
import type { ClientFile } from './fileScope.js';
import { ToolError } from './toolError.js';

export type Drive = <T>(work: Generator<undefined, T, void>, name: string) => Promise<T>;

export class Members {
  private known?: { key: string; source: ByteSource; levels: Levels; hash?: string };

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
      const source = file.source();
      this.known = { key, source, levels: new Levels(source, file.name) };
    }
    return this.known!;
  }

  async format(file: ClientFile) {
    return formatOf((await this.read(file)).source);
  }

  async open(file: ClientFile, steps: Step[], drive: Drive, search?: boolean): Promise<Archive | undefined> {
    const archive = await drive((await this.read(file)).levels.at(steps, search), 'Unpacking the file');
    // an earlier search does not make it a container.
    if (archive?.format === inside && !steps.length && !search) return undefined;
    if (archive) await drive(archive.list(), 'Reading the list of files');
    return archive;
  }
}
