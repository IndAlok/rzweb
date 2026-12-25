import { closeSync, mkdtempSync, openSync, rmSync, truncateSync, writeFileSync, writeSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cached, FileBytes, type ByteSource } from '../../../../mcp/src/fileBytes';
import { diskSource } from '../../../../mcp/src/diskSource';

const folder = mkdtempSync(join(tmpdir(), 'rzweb-bytes-'));
afterAll(() => rmSync(folder, { recursive: true }));

// toEqual takes long on many bytes.
const equal = (a: Uint8Array, b: Uint8Array) => expect(Buffer.compare(a, b)).toBe(0);
const pattern = (size: number, step = 7) => Uint8Array.from({ length: size }, (_, i) => (i * step + (i >> 8)) & 255);

// says what was read from it.
function watched(data: Uint8Array) {
  const reads: [number, number][] = [];
  const source: ByteSource = {
    size: data.length,
    read(at, target) {
      if (at < 0 || at + target.length > data.length) throw new Error('read past the end');
      reads.push([at, target.length]);
      target.set(data.subarray(at, at + target.length));
    },
  };
  return { source, reads };
}

// a plain array that takes the same writes.
class Model {
  bytes: number[];
  constructor(data: Uint8Array) {
    this.bytes = Array.from(data);
  }
  write(at: number, data: Uint8Array) {
    data.forEach((byte, i) => {
      this.bytes[at + i] = byte;
    });
  }
  resize(size: number, fill: number) {
    while (this.bytes.length < size) this.bytes.push(fill);
    this.bytes.length = size;
  }
}

describe('file bytes', () => {
  it('reads like the array it came from, clipped to the file', () => {
    const data = pattern(10000);
    const file = FileBytes.of(data);
    expect(file.size).toBe(10000);
    equal(file.slice(), data);
    expect(file.slice(4090, 4100)).toEqual(data.slice(4090, 4100));
    expect(file.slice(9990, 20000)).toEqual(data.slice(9990));
    expect(file.slice(10000)).toEqual(new Uint8Array(0));
    expect(file.slice(20, 10)).toEqual(new Uint8Array(0));
    const target = new Uint8Array(8).fill(9);
    expect(file.read(9996, target)).toBe(4);
    expect(target).toEqual(Uint8Array.from([...data.slice(9996), 9, 9, 9, 9]));
  });

  it('gives out copies, also of node buffers', () => {
    const data = Buffer.from(pattern(100));
    const file = FileBytes.of(data);
    file.slice(0, 10).fill(0);
    expect(file.slice()).toEqual(pattern(100));
  });

  it('leaves the original and earlier copies alone when it is written', () => {
    const data = pattern(20000);
    const original = FileBytes.of(data);
    const first = original.copy().write(4095, Uint8Array.of(1, 2, 3));
    const second = first.copy().write(4096, Uint8Array.of(9));
    const third = first.write(19999, Uint8Array.of(5));
    expect(third).toBe(first);
    equal(original.slice(), pattern(20000));
    equal(data, pattern(20000));
    expect([...first.slice(4094, 4099)]).toEqual([data[4094], 1, 2, 3, data[4098]]);
    expect([...second.slice(4094, 4099)]).toEqual([data[4094], 1, 9, 3, data[4098]]);
    expect(first.slice(19999)[0]).toBe(5);
    expect(second.slice(19999)[0]).toBe(data[19999]);
  });

  it('gives its bytes at once, without a copy while they are in memory and unchanged', () => {
    const data = pattern(9000);
    const file = FileBytes.of(data);
    expect(file.whole()).toBe(data);
    expect(file.copy().whole()).toBe(data);
    const edited = file.copy().write(10, Uint8Array.of(1));
    expect(edited.whole()).not.toBe(data);
    expect(edited.whole()[10]).toBe(1);
    equal(file.copy().resize(8000).whole(), data.slice(0, 8000));
    equal(file.copy().resize(8000).resize(9000).whole(), Uint8Array.from([...data.slice(0, 8000), ...Array(1000).fill(0)]));
  });

  it('lists where its bytes come from', () => {
    const file = FileBytes.of(pattern(20000)).copy().write(4100, Uint8Array.of(1)).resize(14000).resize(26000).write(24576, Uint8Array.of(2));
    const pieces = [...file.pieces()];
    expect(pieces.map((piece) => ('data' in piece ? piece.data.length : piece))).toEqual(
      [{ from: 0, size: 4096 }, 4096, { from: 8192, size: 5808 }, { zeros: 10576 }, 1424]);
    const joined = pieces.flatMap((piece) => ('data' in piece ? [...piece.data] : 'zeros' in piece ? Array(piece.zeros).fill(0)
      : [...pattern(20000).subarray(piece.from, piece.from + piece.size)]));
    equal(Uint8Array.from(joined), file.slice());
    expect([...FileBytes.of(new Uint8Array(0)).pieces()]).toEqual([]);
    expect([...FileBytes.of(pattern(10)).copy().resize(0).resize(5000).pieces()]).toEqual([{ zeros: 5000 }]);
  });

  it('refuses a write outside of the file', () => {
    const file = FileBytes.of(pattern(10));
    expect(() => file.copy().write(8, new Uint8Array(3))).toThrow(/outside/);
    expect(() => file.copy().write(-1, new Uint8Array(1))).toThrow(/outside/);
  });

  it('does not show removed bytes again when the file grows back', () => {
    const file = FileBytes.of(pattern(9000).fill(7)).copy();
    file.resize(5000).resize(9000);
    expect(file.slice(4990, 5010)).toEqual(Uint8Array.from([...Array(10).fill(7), ...Array(10).fill(0)]));
    file.resize(100).resize(12345, 0xcc);
    expect(file.slice(98, 102)).toEqual(Uint8Array.of(7, 7, 0xcc, 0xcc));
    expect(file.slice(12344)).toEqual(Uint8Array.of(0xcc));
    expect(file.size).toBe(12345);
  });

  it('keeps no memory for appended zeros and one block for any other byte', () => {
    const small = FileBytes.of(pattern(10));
    const zeros = small.copy().resize(6 * 2 ** 30);
    expect(zeros.slice(5 * 2 ** 30, 5 * 2 ** 30 + 3)).toEqual(new Uint8Array(3));
    zeros.write(5 * 2 ** 30, Uint8Array.of(1));
    expect(zeros.slice(5 * 2 ** 30 - 1, 5 * 2 ** 30 + 2)).toEqual(Uint8Array.of(0, 1, 0));
    const filled = small.copy().resize(2 ** 30, 0x90);
    expect(filled.slice(2 ** 30 - 2)).toEqual(Uint8Array.of(0x90, 0x90));
    filled.write(2 ** 29, Uint8Array.of(1));
    expect(filled.slice(2 ** 29 + 4096, 2 ** 29 + 4097)).toEqual(Uint8Array.of(0x90));
  });

  it('answers like a plain array after any order of writes and sizes', () => {
    let seed = 42;
    const random = (limit: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % limit;
    };
    const data = pattern(30000);
    const model = new Model(data);
    let file = FileBytes.of(data).copy();
    const kept: [FileBytes, Uint8Array][] = [];
    for (let step = 0; step < 400; step++) {
      const choice = random(10);
      if (choice === 0) {
        const size = 1 + random(40000);
        const fill = random(3) ? 0 : random(256);
        file.resize(size, fill);
        model.resize(size, fill);
      } else if (choice === 1) {
        kept.push([file, Uint8Array.from(model.bytes)]);
        file = file.copy();
      } else {
        const at = random(file.size);
        const bytes = pattern(Math.min(1 + random(random(4) ? 20 : 9000), file.size - at), 1 + random(250));
        file.write(at, bytes);
        model.write(at, bytes);
      }
      const from = random(file.size);
      const end = from + random(6000);
      equal(file.slice(from, end), Uint8Array.from(model.bytes.slice(from, end)));
    }
    equal(file.slice(), Uint8Array.from(model.bytes));
    for (const [copy, bytes] of kept) equal(copy.slice(), bytes);
    // and every pair of states is compared correctly.
    const states: [FileBytes, Uint8Array][] = [...kept.slice(-6), [file, Uint8Array.from(model.bytes)], [FileBytes.of(data), data]];
    for (const [a, left] of states) {
      for (const [b, right] of states) {
        let first = 0;
        const size = Math.max(left.length, right.length);
        while (first < size && left[first] === right[first]) first++;
        let last = size;
        while (last > first && left[last - 1] === right[last - 1]) last--;
        expect(a.span(b)).toEqual(first < size ? [first, last] : null);
        expect(a.same(b)).toBe(first === size);
      }
    }
  });
});

describe('what changed between two files', () => {
  it('looks only at written blocks of the same source', () => {
    const { source, reads } = watched(pattern(1 << 20));
    const original = new FileBytes(source);
    const edited = original.copy().write(500000, Uint8Array.of(1, 2)).write(900000, Uint8Array.of(3));
    reads.length = 0;
    expect([...original.pairs(edited)].map(([at, a]) => [at, a.length])).toEqual([[499712, 4096], [897024, 4096]]);
    expect(original.span(edited)).toEqual([500000, 900001]);
    expect(reads.reduce((sum, [, length]) => sum + length, 0)).toBeLessThanOrEqual(8 * 4096);
    reads.length = 0;
    const again = edited.copy();
    expect(edited.same(again)).toBe(true);
    again.write(10, Uint8Array.of(9));
    expect(reads).toEqual([[0, 4096]]);
  });

  it('reads nothing to replace whole blocks', () => {
    const { source, reads } = watched(pattern(10000));
    const file = new FileBytes(source).copy().write(4096, pattern(4096, 3)).write(8192, pattern(1808, 5));
    expect(reads).toEqual([]);
    equal(file.slice(4096), Uint8Array.from([...pattern(4096, 3), ...pattern(1808, 5)]));
    expect(file.copy().resize(10010).slice(9999)).toEqual(Uint8Array.from([pattern(1808, 5)[1807], ...Array(10).fill(0)]));
  });

  it('finds that written bytes are the original ones again', () => {
    const data = pattern(9000);
    const original = FileBytes.of(data);
    const there = original.copy().write(5000, Uint8Array.of(1, 2, 3));
    const back = there.copy().write(5000, data.slice(5000, 5003));
    expect(original.same(there)).toBe(false);
    expect(original.same(back)).toBe(true);
    expect(original.span(back)).toBeNull();
  });

  it('compares files of different sources byte by byte', () => {
    const a = FileBytes.of(pattern(300000));
    const b = FileBytes.of(pattern(300000));
    expect(a.same(b)).toBe(true);
    const last = a.slice(299999)[0];
    expect(a.span(b.copy().write(299999, Uint8Array.of(last ^ 1)))).toEqual([299999, 300000]);
    expect(a.span(b.copy().resize(299990))).toEqual([299990, 300000]);
  });
});

describe('sources', () => {
  it('keeps the blocks it read last and passes long reads on', () => {
    const data = pattern(100000);
    const { source, reads } = watched(data);
    const file = new FileBytes(cached(source, 1000, 3, 1));
    expect(file.slice(1500, 2500)).toEqual(data.slice(1500, 2500));
    expect(reads).toEqual([[1000, 1000], [2000, 1000]]);
    file.slice(1999, 2001);
    expect(reads).toHaveLength(2);
    file.slice(5000, 5001);
    file.slice(1000, 1001);
    file.slice(6000, 6001);
    // block 2 was used least recently, so it had to go.
    reads.length = 0;
    file.slice(1000, 1001);
    file.slice(2000, 2001);
    expect(reads).toEqual([[2000, 1000]]);
    reads.length = 0;
    equal(file.slice(10500, 30500), data.slice(10500, 30500));
    expect(reads).toEqual([[10500, 20000]]);
    file.slice(99999, 100000);
    expect(reads.at(-1)).toEqual([99000, 1000]);
  });

  it('reads ahead of a reader that goes through the file in order', () => {
    const data = pattern(100000);
    const { source, reads } = watched(data);
    const file = new FileBytes(cached(source, 1000, 20, 8));
    const read = (...blocks: number[]) => {
      reads.length = 0;
      for (const block of blocks) equal(file.slice(block * 1000, block * 1000 + 1000), data.slice(block * 1000, block * 1000 + 1000));
      return reads;
    };
    expect(read(10, 11, 12, 13, 14, 15, 16, 17)).toEqual([[10000, 1000], [11000, 2000], [13000, 4000], [17000, 8000]]);
    // what was read ahead stays, and another place starts with one block again.
    expect(read(24, 50, 18)).toEqual([[50000, 1000]]);
    expect(read(98, 99)).toEqual([[98000, 1000], [99000, 1000]]);
  });

  it('reads a file above 4 gib from the disk', () => {
    const path = join(folder, 'large');
    const size = 5 * 2 ** 30 + 3;
    writeFileSync(path, '');
    truncateSync(path, size);
    const fd = openSync(path, 'r+');
    writeSync(fd, Uint8Array.of(1, 2, 3), 0, 3, size - 3);
    writeSync(fd, Uint8Array.of(7), 0, 1, 2 ** 32);
    closeSync(fd);
    const file = new FileBytes(diskSource(path));
    expect(file.size).toBe(size);
    expect(file.slice(size - 4)).toEqual(Uint8Array.of(0, 1, 2, 3));
    expect(file.slice(2 ** 32 - 1, 2 ** 32 + 2)).toEqual(Uint8Array.of(0, 7, 0));
    const edited = file.copy().write(2 ** 32, Uint8Array.of(8, 9));
    expect(edited.slice(2 ** 32 - 1, 2 ** 32 + 2)).toEqual(Uint8Array.of(0, 8, 9));
    expect(file.span(edited)).toEqual([2 ** 32, 2 ** 32 + 2]);
  });

  it('says so when a file got shorter or cannot be read any more', () => {
    const path = join(folder, 'short');
    writeFileSync(path, pattern(5000));
    const file = new FileBytes(diskSource(path));
    truncateSync(path, 100);
    expect(() => file.slice(50, 200)).toThrow('The original file of this project was changed on disk.');
    expect(() => file.slice(0, 10)).toThrow('The original file of this project was changed on disk.');
    writeFileSync(path, pattern(5000));
    const again = new FileBytes(diskSource(path));
    rmSync(path);
    writeFileSync(path, pattern(6000));
    utimesSync(path, 1, 1);
    expect(() => again.slice(0, 10)).toThrow('The original file of this project was changed on disk.');
  });
});
