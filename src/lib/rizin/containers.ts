import type { Archive, Row } from '../../../mcp/src/containers/archive';
import type { Placement } from '../../../mcp/src/containers/container';
import type { Kind } from '../../../mcp/src/containers/kind';
import { endingOf } from '../../../mcp/src/names';
import { originPath, type ProjectOrigin } from '../../../mcp/src/projectBundle';
import { ToolError, type ErrorCode } from '../../../mcp/src/toolError';

export type { Row };

export interface Listing {
  format: string;
  trail: string[];
  notes: string[];
  total: number;
  // other data precedes it, such as an unpacker stub.
  behind: boolean;
  single: boolean;
}

export interface Requests {
  list(level: number[], search?: boolean): Listing | undefined;
  identify(level: number[]): void;
  look(level: number[], index: number): Kind | undefined;
  find(level: number[], wanted: Parameters<Archive['find']>[0]): number;
  rows(level: number[], from: number, to: number): Row[];
  wraps(level: number[], index: number): boolean;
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
  // grows a lot, so it waits for a go or stop.
  | { grows: Growth }
);

export interface Growth {
  size: number;
  packed: number;
}

interface Options {
  signal?: AbortSignal;
  onProgress?: (progress: Progress) => void;
  // without it, large growth is refused.
  onGrowth?: (growth: Growth) => Promise<boolean>;
}

interface Waiting extends Options {
  resolve(value: unknown): void;
  reject(error: unknown): void;
}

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
        void (waiting.onGrowth?.(data.grows) ?? Promise.resolve(false)).then((yes) => {
          worker.postMessage({ id: data.id, name: yes ? 'go on' : 'stop' });
          if (!yes) waiting.reject(new ToolError('cancelled', 'Stopped.'));
        });
      } else waiting.resolve(data.value);
    };
    worker.onerror = (event) => {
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
  name: string;
  origin: ProjectOrigin;
  place?: Placement;
  program: boolean;
  packed?: Pick<Row, 'name' | 'index'>;
}

export async function takeMember(reader: ContainerReader, { level, index, itself }: { level: number[]; index: number; itself?: boolean }, most: number, options: Options): Promise<Member> {
  const { file: container } = reader;
  const { blob, hash, name, trail, offset, place, single, program, packed } = await reader.ask('unpack', [level, index, most, itself], options);
  // library and universal file members keep their old names.
  if (offset !== undefined && !level.length && !packed) {
    const label = name.replace(/[\\/]/g, '_').slice(0, 180);
    return { file: new File([blob], `${container.name} \u00b7 ${label} @ 0x${offset.toString(16)}`), name, origin: { kind: 'member', name: container.name, hash }, place, program };
  }
  // rizin knows some files only by their extension.
  const title = endingOf(name) ? name : single ? '' : packed ?? name;
  return {
    file: new File([blob], container.name + (title && ' \u00b7 ' + title.replace(/^.*\//, ''))), name,
    origin: { kind: 'member', name: container.name, hash, path: originPath([...trail, name]) }, place, program,
    packed: packed === undefined ? undefined : { name: packed, index },
  };
}
