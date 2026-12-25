import type { Archive, Row } from '../../../mcp/src/containers/archive';
import type { Placement } from '../../../mcp/src/containers/container';
import type { Kind } from '../../../mcp/src/containers/kind';
import { endingOf } from '../../../mcp/src/names';
import { originPath, type ProjectOrigin } from '../../../mcp/src/projectBundle';
import { ToolError, type ErrorCode } from '../../../mcp/src/toolError';

export type { Row };

export interface Listing {
  format: string;
  // the names of the files that lead here from the one that was picked.
  trail: string[];
  notes: string[];
  total: number;
  // something else comes first, such as a program that unpacks it.
  behind: boolean;
  // the file is only another way to write down the one inside.
  single: boolean;
}

// what the worker answers. a level is named by the numbers of the files that lead to it.
export interface Requests {
  // nothing when the file is no container. with `search`, known files are looked for in it then.
  list(level: number[], search?: boolean): Listing | undefined;
  // looks at the first bytes of every file.
  identify(level: number[]): void;
  // looks at one of them, or at the file that a link stands for.
  look(level: number[], index: number): Kind | undefined;
  // how many files fit. the rows are asked for afterwards.
  find(level: number[], wanted: Parameters<Archive['find']>[0]): number;
  rows(level: number[], from: number, to: number): Row[];
  // it is only packed or written down as text, so that it stands for the one file inside.
  wraps(level: number[], index: number): boolean;
  // the content of one file, or of the one that it stands for, up to that many bytes.
  unpack(level: number[], index: number, most: number, itself?: boolean): {
    blob: Blob; hash?: string; name: string; trail: string[]; offset?: number; place?: Placement; single: boolean; program: boolean; packed?: string;
  };
}

export type Request = { id: number } & ({ [Name in keyof Requests]: { name: Name; args: Parameters<Requests[Name]> } }[keyof Requests] | { name: 'stop' } | { name: 'go on' });

export interface Progress {
  done: number;
  total?: number;
}

export type Answer = { id: number } & (
  { value: ReturnType<Requests[keyof Requests]> } | { error: string; code: ErrorCode } | { progress: Progress }
  // it grows a lot. the work waits until it is told to go on or to stop.
  | { grows: { size: number; packed: number } }
);

interface Options {
  signal?: AbortSignal;
  onProgress?: (progress: Progress) => void;
  onGrowth?: (growth: { size: number; packed: number }) => Promise<boolean>;
}

interface Waiting extends Options {
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

// reads the files inside a file. nothing of it runs on the page, and nothing is loaded before the first question.
export class ContainerReader {
  private worker: Worker | null = null;
  private count = 0;
  private readonly waiting = new Map<number, Waiting>();

  constructor(readonly file: File) {}

  ask<Name extends keyof Requests>(name: Name, args: Parameters<Requests[Name]>, options: Options = {}) {
    const { signal } = options;
    const id = ++this.count;
    const worker = this.worker ??= this.start();
    return new Promise<ReturnType<Requests[Name]>>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const stop = () => {
        this.waiting.delete(id);
        worker.postMessage({ id, name: 'stop' });
        reject(signal!.reason);
      };
      signal?.addEventListener('abort', stop);
      const end = <T>(then: (value: T) => void) => (value: T) => {
        signal?.removeEventListener('abort', stop);
        this.waiting.delete(id);
        then(value);
      };
      this.waiting.set(id, { ...options, resolve: end(resolve as (value: unknown) => void), reject: end(reject) });
      worker.postMessage({ id, name, args });
    });
  }

  private start() {
    const worker = new Worker(new URL('./containers.worker.ts', import.meta.url), { type: 'module', name: 'containers' });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const waiting = this.waiting.get(data.id);
      if (!waiting) return;
      if ('progress' in data) waiting.onProgress?.(data.progress);
      else if ('error' in data) waiting.reject(new ToolError(data.code, data.error));
      else if ('grows' in data) {
        void (waiting.onGrowth?.(data.grows) ?? Promise.resolve(true)).then((yes) => {
          worker.postMessage({ id: data.id, name: yes ? 'go on' : 'stop' });
          if (!yes) waiting.reject(new ToolError('cancelled', 'Stopped.'));
        });
      } else waiting.resolve(data.value);
    };
    worker.onerror = (event) => {
      // the next question starts a new one.
      this.close(new Error(event.message || 'The file could not be read.'));
    };
    worker.postMessage(this.file);
    return worker;
  }

  close(reason: Error = new ToolError('cancelled', 'Stopped.')) {
    this.worker?.terminate();
    this.worker = null;
    [...this.waiting.values()].forEach(({ reject }) => reject(reason));
  }
}

export interface Member {
  file: File;
  // the path in the container.
  name: string;
  origin: ProjectOrigin;
  // how the container says that it is opened.
  place?: Placement;
  // its first bytes are those of a program.
  program: boolean;
  // the file that was asked for, when this is what it stands for.
  packed?: Pick<Row, 'name' | 'index'>;
}

// takes one file out of its container.
export async function takeMember(reader: ContainerReader, { level, index, itself }: { level: number[]; index: number; itself?: boolean }, most: number, options: Options): Promise<Member> {
  const { file: container } = reader;
  const { blob, hash, name, trail, offset, place, single, program, packed } = await reader.ask('unpack', [level, index, most, itself], options);
  // members of a library or a universal file are named the way they always were.
  if (offset !== undefined && !level.length && !packed) {
    const label = name.replace(/[\\/]/g, '_').slice(0, 180);
    return { file: new File([blob], `${container.name} \u00b7 ${label} @ 0x${offset.toString(16)}`), name, origin: { kind: 'member', name: container.name, hash }, place, program };
  }
  // rizin knows some files by the ending of their name alone.
  const title = endingOf(name) ? name : single ? '' : packed ?? name;
  return {
    file: new File([blob], container.name + (title && ' \u00b7 ' + title.replace(/^.*\//, ''))), name,
    origin: { kind: 'member', name: container.name, hash, path: originPath([...trail, name]) }, place, program,
    packed: packed === undefined ? undefined : { name: packed, index },
  };
}
