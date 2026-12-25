import type { FileBytes } from './fileBytes.js';

interface FileNode {
  usedBytes: number;
  timestamp: number;
  node_ops: object;
  stream_ops: object;
}

// the part of the module's file system that is needed here.
export interface EngineFiles {
  writeFile(path: string, data: string): void;
  lookupPath(path: string): { node: FileNode };
  ErrnoError: new (errno: number) => Error;
}

const errno = { EIO: 29, ENODEV: 43, ENOSPC: 51 };
// a command that read this much in order goes through the file.
const STEADY = 16 << 20;

// the file that the engine has open. it is read in pieces and never copied into the engine.
export class EngineFile {
  // why a read failed. what the engine answered since then can be wrong.
  private failure: unknown;
  private changed: FileBytes | null = null;
  private readonly node: FileNode;
  private passed = { from: 0, at: 0, end: 0 };
  // is told where a command is that reads the file from one end to the other.
  reading?: (at: number, size: number) => void;

  constructor(files: EngineFiles, path: string, private bytes: FileBytes) {
    files.writeFile(path, '');
    this.node = files.lookupPath(path).node;
    const attempt = <T>(run: () => T) => {
      try {
        return run();
      } catch (error) {
        // no memory for another block. the engine says which bytes it could not write.
        if (error instanceof RangeError) throw new files.ErrnoError(errno.ENOSPC);
        this.failure = error;
        throw new files.ErrnoError(errno.EIO);
      }
    };
    const view = (heap: Int8Array, start: number, length: number) => new Uint8Array(heap.buffer, heap.byteOffset + start, length);
    this.node.node_ops = {
      ...this.node.node_ops,
      setattr: (node: FileNode & { mode: number }, { mode, timestamp, size }: { mode?: number; timestamp?: number; size?: number }) => {
        if (mode !== undefined) node.mode = mode;
        if (timestamp !== undefined) node.timestamp = timestamp;
        if (size !== undefined && size !== this.current.size) attempt(() => this.change().resize(size));
        node.usedBytes = this.current.size;
      },
    };
    this.node.stream_ops = {
      ...this.node.stream_ops,
      read: (_: unknown, heap: Int8Array, start: number, length: number, at: number) => attempt(() => {
        this.follow(at, length);
        return this.current.read(at, view(heap, start, length));
      }),
      write: (_: unknown, heap: Int8Array, start: number, length: number, at: number) => attempt(() => {
        const file = this.change();
        if (at + length > file.size) file.resize(at + length);
        file.write(at, view(heap, start, length));
        this.node.usedBytes = file.size;
        return length;
      }),
      // the engine falls back to reading.
      mmap: () => { throw new files.ErrnoError(errno.ENODEV); },
      msync: undefined,
      allocate: undefined,
    };
    this.set(bytes);
  }

  private get current() {
    return this.changed ?? this.bytes;
  }

  private follow(at: number, length: number) {
    const { passed } = this;
    if (at < passed.at || at > passed.end) passed.from = at;
    if (at > passed.at && at - passed.from >= STEADY) this.reading?.(at, this.current.size);
    passed.at = at;
    passed.end = at + length;
  }

  private change() {
    return this.changed ??= this.bytes.copy();
  }

  // the engine only knows that a read failed, not why.
  checkReads() {
    const { failure } = this;
    this.failure = undefined;
    if (failure) throw failure;
  }

  // since the bytes were set or taken.
  get written() {
    return this.changed !== null;
  }

  // the same object as before when the engine wrote nothing.
  take() {
    const { current } = this;
    this.set(current);
    return current;
  }

  set(bytes: FileBytes) {
    this.bytes = bytes;
    this.changed = null;
    this.node.usedBytes = bytes.size;
  }
}
