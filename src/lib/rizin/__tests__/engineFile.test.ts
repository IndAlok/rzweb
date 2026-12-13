import { describe, expect, it } from 'vitest';
import { EngineFile, type EngineFiles } from '../../../../mcp/src/engineFile';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { fixture, startSession, withEngine } from './engine';

class ErrnoError extends Error {
  constructor(readonly errno: number) {
    super('errno ' + errno);
  }
}

function open(bytes: FileBytes) {
  const node: any = { mode: 0o100666, usedBytes: 0, timestamp: 0, node_ops: { getattr: () => 'kept' }, stream_ops: { llseek: () => 'kept' } };
  const files = { writeFile: () => {}, lookupPath: () => ({ node }), ErrnoError } as unknown as EngineFiles;
  const file = new EngineFile(files, '/work/a', bytes);
  const heap = new Int8Array(new ArrayBuffer(64), 8);
  return {
    file, node,
    read(at: number, length: number) {
      const count = node.stream_ops.read(null, heap, 4, length, at);
      return [...new Uint8Array(heap.buffer, 12, count)];
    },
    write(at: number, ...values: number[]) {
      heap.set(values, 4);
      return node.stream_ops.write(null, heap, 4, values.length, at);
    },
    truncate: (size: number) => node.node_ops.setattr(node, { size }),
  };
}

const failsWith = (run: () => unknown, errno: number) => {
  try {
    run();
  } catch (error) {
    return expect((error as ErrnoError).errno).toBe(errno);
  }
  throw new Error('It did not fail.');
};

describe('the file that the engine has open', () => {
  it('tells where the engine is while it reads a large file in order', () => {
    const MiB = 2 ** 20;
    const { file, node } = open(new FileBytes({ size: 100 * MiB, read: () => {} }));
    const heap = new Int8Array(8 * MiB);
    const read = (at: number) => node.stream_ops.read(null, heap, 0, heap.length, at * MiB);
    const told: number[] = [];
    file.reading = (at, size) => { told.push(at / MiB, size / MiB); };
    [0, 64, 8, 90, 16, 1].forEach(read);
    expect(told).toEqual([]);
    [20, 27, 34, 41, 48, 55].forEach(read);
    expect(told).toEqual([41, 100, 48, 100, 55, 100]);
    file.set(new FileBytes({ size: 50 * MiB, read: () => {} }));
    read(20);
    expect(told).toHaveLength(6);
  });

  it('gives the same object back while nothing is written', () => {
    const bytes = FileBytes.of(Uint8Array.of(1, 2, 3, 4));
    const { file, node, read, truncate } = open(bytes);
    expect([node.usedBytes, node.node_ops.getattr(), node.stream_ops.llseek()]).toEqual([4, 'kept', 'kept']);
    expect(read(1, 10)).toEqual([2, 3, 4]);
    expect(read(4, 10)).toEqual([]);
    truncate(4);
    expect(file.written).toBe(false);
    expect(file.take()).toBe(bytes);
  });

  it('hands out what was written and leaves the bytes before it alone', () => {
    const bytes = FileBytes.of(Uint8Array.of(1, 2, 3, 4));
    const { file, node, read, write, truncate } = open(bytes);
    expect(write(1, 9)).toBe(1);
    expect(file.written).toBe(true);
    const first = file.take();
    expect([...first.slice()]).toEqual([1, 9, 3, 4]);
    expect(file.take()).toBe(first);
    write(6, 7);
    expect([node.usedBytes, read(0, 20)]).toEqual([7, [1, 9, 3, 4, 0, 0, 7]]);
    truncate(2);
    expect([node.usedBytes, read(0, 20)]).toEqual([2, [1, 9]]);
    expect([...first.slice()]).toEqual([1, 9, 3, 4]);
    expect([...bytes.slice()]).toEqual([1, 2, 3, 4]);
    file.set(bytes);
    expect([file.written, node.usedBytes, read(0, 20)]).toEqual([false, 4, [1, 2, 3, 4]]);
  });

  it('never maps the file and says why it could not read it', () => {
    const gone = new Error('gone.bin was moved.');
    const { file, node, read } = open(new FileBytes({ size: 10, read: () => { throw gone; } }));
    failsWith(() => node.stream_ops.mmap(), 43);
    expect(() => file.checkReads()).not.toThrow();
    failsWith(() => read(0, 4), 29);
    expect(() => file.checkReads()).toThrow(gone);
    expect(() => file.checkReads()).not.toThrow();
  });

  withEngine('a folder is listed whatever its files are called', async () => {
    const session = await startSession();
    await session.open({ name: 'tiny', data: fixture('tiny') }, { noAnalysis: true, enableCache: false });
    const listed = await session.executeCommand('echo a > hasOwnProperty; echo b > constructor; ls -q');
    expect(listed.trim().split('\n')).toEqual(expect.arrayContaining(['constructor', 'hasOwnProperty']));
    await session.close();
  });

  withEngine('takes every kind of write of the engine', async () => {
    const data = fixture('tiny');
    const session = await startSession();
    await session.open({ name: 'tiny', data }, { noAnalysis: true, enableCache: false });
    session.setWriteMode(true);
    const bytes = (at: number, length: number) => Buffer.from(session.readFileSlice(at, length)).toString('hex');
    await session.executeCommand('e io.va=false');
    await session.executeCommand('wx 11223344 @ 0x10');
    expect(bytes(0x10, 4)).toBe('11223344');
    await session.executeCommand('w0 8 @ 0x12');
    expect(bytes(0x10, 10)).toBe('1122' + '00'.repeat(8));
    await session.executeCommand('r+ 8 @ 0x10');
    expect(session.imageSize).toBe(data.length + 8);
    expect(bytes(0x18, 10)).toBe('1122' + '00'.repeat(8));
    await session.executeCommand('r ' + (data.length - 100));
    expect(session.imageSize).toBe(data.length - 100);
    session.resetImage();
    expect(Buffer.compare(session.readFileSlice(0, data.length), data)).toBe(0);
    expect(session.imageSize).toBe(data.length);
    await session.close();
  });
});
