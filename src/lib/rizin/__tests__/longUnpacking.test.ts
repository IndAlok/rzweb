import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Archive } from '../../../../mcp/src/containers/archive';
import { Members } from '../../../../mcp/src/members';
import { agreeing, Growth, Input, originOf, part, type Chunks, type Unpacked } from '../../../../mcp/src/containers/bytes';
import { bunzip2 } from '../../../../mcp/src/containers/bzip2';
import { crc32 } from '../../../../mcp/src/containers/checksums';
import { finish, Room, whole, type Format } from '../../../../mcp/src/containers/container';
import { isLayout, type TextLayout } from '../../../../mcp/src/containers/hexText';
import { inflate } from '../../../../mcp/src/containers/inflate';
import { Levels } from '../../../../mcp/src/containers/levels';
import { unlz4 } from '../../../../mcp/src/containers/lz4';
import { unlzma2 } from '../../../../mcp/src/containers/lzma';
import { gunzip, gzip, lz4 } from '../../../../mcp/src/containers/packed';
import { unxz } from '../../../../mcp/src/containers/xz';
import { openZip } from '../../../../mcp/src/containers/zip';
import { unzstd } from '../../../../mcp/src/containers/zstd';
import { matchDebugFile, wantedDebug } from '../../../../mcp/src/debugMatch';
import { FileBytes, type ByteSource } from '../../../../mcp/src/fileBytes';
import { isReferenceData } from '../../../../mcp/src/referenceData';
import { readDatabase } from '../../../../mcp/src/rizinDatabase';
import type { Answer, Requests } from '../containers';
import * as samples from './helpers/containerSamples';

const { elf, lz4Frame, numbers } = samples;
const MIB = 1 << 20;
const join = (...parts: (Uint8Array | number[] | string)[]) => new Uint8Array(Buffer.concat(parts.map((part) => typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));
const times = (count: number, part: Uint8Array | number[] | string) => new Uint8Array(Buffer.alloc(part.length * count, join(part)));
const zeros = (size: number) => new Uint8Array(size);
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');
const pack = (data: Uint8Array | string) => new Uint8Array(zlib.gzipSync(data, { level: 1 }));

const sourceOf = (data: Uint8Array): ByteSource => ({ data, size: data.length, read: (at, target) => target.set(data.subarray(at, at + target.length)) });
function onDisk(data: Uint8Array) {
  const disk = { bytes: 0, goes: 0 };
  const source: ByteSource = { size: data.length, read(at, target) {
    disk.bytes += target.length;
    disk.goes++;
    target.set(data.subarray(at, at + target.length));
  } };
  return { disk, source };
}

function open(data: Uint8Array | ByteSource, name = 'sample') {
  const archive = finish(new Levels(data instanceof Uint8Array ? sourceOf(data) : data, name).at([]))!;
  finish(archive.list());
  return archive;
}
const contentOf = (data: Uint8Array | ByteSource) => text(whole(open(data).content(0).unpack()));

function made(kind: 'Uint8Array' | 'Uint32Array') {
  const lengths: number[] = [];
  vi.stubGlobal(kind, new Proxy(globalThis[kind], {
    construct(target, args) {
      if (typeof args[0] === 'number') lengths.push(args[0]);
      return Reflect.construct(target, args);
    },
  }));
  return lengths;
}
afterEach(() => vi.unstubAllGlobals());

function longestStep(work: Generator<unknown>) {
  const lengths = made('Uint8Array');
  let longest = 0;
  for (let done, before = 0; !done; before = lengths.length) {
    ({ done } = work.next());
    longest = Math.max(longest, lengths.slice(before).filter((length) => length === MIB).length);
  }
  return longest;
}
const stepsOf = (work: Generator<unknown>) => {
  let steps = 0;
  while (!work.next().done) steps++;
  return steps;
};

const header = (name: string, size: number) => {
  const bytes = Buffer.alloc(512);
  bytes.write(name);
  bytes.write(size.toString(8).padStart(11, '0'), 124);
  bytes.write('ustar\x0000', 257);
  bytes.fill(' ', 148, 156);
  bytes.write(bytes.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0'), 148);
  return bytes;
};

const empty = { gzip: new Uint8Array(zlib.gzipSync('')), bzip2: (level: number) => join('BZh' + level, [0x17, 0x72, 0x45, 0x38, 0x50, 0x90], zeros(4)) };
const xzFlags = join([0, 0], numbers([4, crc32(zeros(2))]));
const xzIndex = join(zeros(4), numbers([4, crc32(zeros(4))]));
const xzEnd = join(numbers([4, 1]), zeros(2));
const emptyXz = join([0xfd], '7zXZ\0', xzFlags, xzIndex, numbers([4, crc32(xzEnd)]), xzEnd, 'YZ');
const zstdStart = [0x28, 0xb5, 0x2f, 0xfd, 0x20, 0];
const skipped = (size: number) => join([0x50, 0x2a, 0x4d, 0x18], numbers([4, size]));

const record = ':0100000001FE\r\n';
const lastRecord = ':00000001FF\r\n';

describe('parts of a packed file that hold nothing', () => {
  const parts: [string, (input: Input) => Chunks, start: Uint8Array | number[], part: Uint8Array | number[], end: Uint8Array | number[], together: number][] = [
    ['zstd blocks', unzstd, zstdStart, [0, 0, 0], [1, 0, 0], 1024],
    ['zstd frames', unzstd, [], [...zstdStart, 1, 0, 0], [], 1],
    ['bzip2 streams', bunzip2, [], empty.bzip2(1), [], 1],
    ['deflated blocks', gunzip, empty.gzip.subarray(0, 10), [0, 0, 0, 255, 255], empty.gzip.subarray(10), 1024],
    ['gzip members', gunzip, [], empty.gzip, [], 1],
    ['lz4 frames', unlz4, [], lz4Frame(zeros(0)), [], 1],
    ['xz streams', unxz, [], emptyXz, [], 1],
  ];

  it.each(parts)('%s: control comes back between them', (_, unpack, start, part, end, together) => {
    const data = join(start, times(4096, part), end);
    expect(whole(unpack(new Input(sourceOf(data))))).toHaveLength(0);
    expect(stepsOf(unpack(new Input(sourceOf(data))))).toBeGreaterThanOrEqual(4096 / together);
  });

  it('more than 4 MiB of them in a packed file are damaged', () => {
    for (const [name, , start, part, end] of parts.filter(([name]) => /blocks|xz/.test(name))) {
      const data = join(start, times(Math.ceil(5 * MIB / part.length), part), end);
      expect(() => contentOf(pack(data)), name).toThrow('A long part of it holds nothing. The file is damaged.');
      expect(contentOf(data), name).toBe('');
    }
  });

  it('streams of bzip2 share the memory for a block, whatever their levels are', () => {
    const data = join(...Array.from({ length: 40 }, (_, i) => empty.bzip2(i % 2 ? 9 : 1)));
    const lengths = made('Uint32Array');
    expect(whole(bunzip2(new Input(sourceOf(data))))).toHaveLength(0);
    expect(lengths.filter((length) => length >= 100_000)).toEqual([100_000, 900_000]);
  });

  it('frames of zstd share the memory for a block', () => {
    const lengths = made('Uint8Array');
    expect(whole(unzstd(new Input(sourceOf(times(100, [...zstdStart, 1, 0, 0])))))).toHaveLength(0);
    expect(lengths.filter((length) => length >= 1 << 17)).toHaveLength(2);
  });

  it('the first piece of a zlib file is no empty one', () => {
    const blocks = join([0x78, 1], times(1100, [0, 1, 0, 254, 255, 65]), [3, 0]);
    expect(inflate(new Input(sourceOf(blocks), 2)).next().value).toEqual(join('A'.repeat(1023)));
  });

  it('a compressed project may begin with one', async () => {
    const project = '/\ntype=rizin rz-db project\nversion=17\n';
    expect(text(await readDatabase('a.rzdb', FileBytes.of(join(empty.gzip, pack(project)))))).toBe(project);
  });

  it('the index of an xz file is as long as it has blocks', () => {
    const count = 200_000;
    const start = join([2, 0, 0x21, 1], zeros(4));
    const block = join(start, numbers([4, crc32(start)]), [1, 0, 0, 120, 0], zeros(3));
    const rows = join([0, count & 127 | 128, count >> 7 & 127 | 128, count >> 14], times(count, [17, 1]));
    const index = join(rows, zeros(-rows.length & 3));
    const end = join(numbers([4, index.length / 4]), zeros(2));
    const input = new Input(sourceOf(join([0xfd], '7zXZ\0', xzFlags, times(count, block), index, numbers([4, crc32(index)]), numbers([4, crc32(end)]), end, 'YZ')));
    let size = 0;
    for (const chunk of unxz(input)) {
      size += chunk.length;
      if (chunk.length) input.quiet = 4 * MIB - 300_000;
    }
    expect(size).toBe(count);
  });
});

describe('a packed file that several read', () => {
  const data = new Uint8Array(2.2 * MIB).map((_, i) => i * 31 + (i >> 8) * 7 + (i >> 16));
  const content = { size: data.length, *unpack(): Chunks { for (let at = 0; at < data.length; at += 300_000) yield data.subarray(at, at + 300_000); } };
  const held = () => new Room().hold(content) as Unpacked;
  const all = (source: ByteSource) => {
    const bytes = new Uint8Array(data.length);
    source.read(0, bytes);
    return Buffer.compare(bytes, data);
  };

  it('the next one gets the same bytes when somebody leaves halfway', () => {
    for (let steps = 1, done: boolean | undefined; !done; steps++) {
      const source = held();
      const reader = source.seek(data.length - 1);
      for (let i = 0; i < steps; i++) ({ done } = reader.next());
      expect(all(source)).toBe(0);
    }
  });

  it('two at the same time get the same bytes', () => {
    const source = held();
    const readers = [source.seek(data.length - 1), source.seek(MIB)];
    while (readers.filter((reader) => !reader.next().done).length);
    expect(all(source)).toBe(0);
  });
});

describe('a file of a list that is still read', () => {
  const entry = (name: string, inode: number, links: number, data: Uint8Array) => {
    const head = join('070701', ...[inode, 0o100755, 0, 0, links, 0, data.length, 0, 0, 0, 0, name.length + 1, 0].map((value) => value.toString(16).padStart(8, '0')), name, [0]);
    return join(head, zeros(-head.length & 3), data, zeros(-data.length & 3));
  };
  // as linux does it: only the last hard link carries the bytes.
  const linked = (data: Uint8Array) => pack(join(entry('first', 7, 2, zeros(0)), entry('large', 8, 1, zeros(128 * MIB)), entry('last', 7, 2, data), entry('TRAILER!!!', 0, 1, zeros(0))));

  it('what is packed under several names is found', () => {
    const levels = new Levels(sourceOf(linked(pack('inside'))), 'initrd.gz');
    const archive = finish(levels.at([]))!;
    const list = archive.list();
    while (!archive.members.length) list.next();
    expect(finish(levels.at([0]))).toMatchObject({ format: { id: 'gzip' }, members: [{}] });
    expect(archive.row(0)).toMatchObject({ name: 'first', size: pack('inside').length });
  });

  it('the page gives the bytes of one with several names', async () => {
    const answers: Answer[] = [];
    let heard = () => undefined as void;
    const self = { postMessage(answer: Answer) { answers.push(answer); heard(); }, onmessage: undefined as unknown as (event: { data: unknown }) => Promise<void> };
    vi.stubGlobal('self', self);
    vi.resetModules();
    await import('../containers.worker');
    const wait = async (wanted: (answer: Answer) => unknown) => {
      while (!answers.some(wanted)) await new Promise<void>((resolve) => { heard = resolve; });
      return answers.find(wanted)!;
    };
    void self.onmessage({ data: new File([linked(elf(5000)) as BlobPart], 'initrd.gz') });
    void self.onmessage({ data: { id: 1, name: 'list', args: [[]] } });
    await wait((answer) => 'progress' in answer && answer.progress.done);
    expect(answers.filter((answer) => 'value' in answer)).toEqual([]);
    void self.onmessage({ data: { id: 2, name: 'unpack', args: [[], 0, 1 << 30] } });
    const { value } = await wait(({ id, ...answer }) => id === 2 && !('progress' in answer)) as { value: ReturnType<Requests['unpack']> };
    expect(await wait(({ id, ...answer }) => id === 1 && !('progress' in answer))).toMatchObject({ value: { total: 3 } });
    expect(value).toMatchObject({ name: 'first', program: true });
    expect(new Uint8Array(await value.blob.arrayBuffer())).toEqual(elf(5000));
  });
});

describe('parts of a packed file that are not needed', () => {
  it('what lz4 skips is not held in memory', () => {
    const [before, behind] = ['before', 'behind'].map((word) => lz4Frame(join(word)));
    const data = pack(join(before, skipped(9 * MIB), zeros(9 * MIB), behind));
    const cut = pack(join(before, skipped(9 * MIB), zeros(8 * MIB)));
    const lengths = made('Uint8Array');
    expect(contentOf(data)).toBe('beforebehind');
    expect(Math.max(...lengths)).toBe(MIB);
    expect(() => contentOf(cut)).toThrow('It ends in the middle.');
  });

  it('what zstd skips is read once', () => {
    const data = join(times(20_000, skipped(0)), zstdStart, [1, 0, 0]);
    const { disk, source } = onDisk(data);
    const archive = open(source);
    disk.bytes = 0;
    expect(whole(archive.content(0).unpack())).toHaveLength(0);
    expect(disk.bytes).toBeLessThan(data.length + 4096);
  });

  it('the size of a zstd file is told by few reads', () => {
    const data = join([0x28, 0xb5, 0x2f, 0xfd, 0x20, 1], times(20_000, [0, 0, 0]), [9, 0, 0, 65]);
    const { disk, source } = onDisk(data);
    expect(open(source).members[0].size).toBe(1);
    expect(disk.goes).toBeLessThan(data.length / 4096 + 20);
  });

  it('zeros behind an xz file are not looked at to tell its size', () => {
    const { disk, source } = onDisk(join(emptyXz, zeros(100_000)));
    expect(open(source).members[0].size).toBeUndefined();
    expect(disk.goes).toBeLessThan(20);
    expect(open(emptyXz).members[0].size).toBe(0);
  });

  it('the size of an lz4 file is the one of all its frames, told by few reads', () => {
    const sizeOf = (...parts: Parameters<typeof join>) => {
      const archive = Archive.open(sourceOf(join(...parts)), 'a.lz4')!;
      finish(archive.list());
      return archive.members[0].size;
    };
    const [first, second] = [lz4Frame(join('first')), lz4Frame(times(20_000, 'second'), { sums: false })];
    expect(sizeOf(first, skipped(20), zeros(20), second, first)).toBe(120_010);
    expect(sizeOf(first, lz4Frame(join('unknown'), { size: false }))).toBeUndefined();
    expect(sizeOf(first, lz4Frame(join('older'), { legacy: true }))).toBeUndefined();
    expect(sizeOf(first, zeros(20), first)).toBeUndefined();
    expect(sizeOf(first, second.subarray(0, 100))).toBe(120_005);
    const { disk, source } = onDisk(join(lz4Frame(zeros(40 * MIB)), first));
    expect(open(source).members[0].size).toBe(40 * MIB + 5);
    expect(disk.goes).toBeLessThan(source.size / 4096 + 20);
  });

  it('all frames of an lz4 file are listed', () => {
    const tar = [join(header('a', MIB), zeros(MIB)), join(header('b', 3 * MIB), zeros(3 * MIB), header('c', 0), zeros(1024))];
    for (const size of [true, false]) expect(open(join(...tar.map((data) => lz4Frame(data, { size })))).members.map(({ name }) => name)).toEqual(['a', 'b', 'c']);
  });

  it('64 MiB of zeros are the end of a packed file inside another one', () => {
    const data = (count: number) => join(pack('first'), zeros(count * MIB), pack('second'));
    expect(contentOf(pack(data(2)))).toBe('firstsecond');
    expect(contentOf(pack(data(70)))).toBe('first');
    expect(contentOf(data(70))).toBe('firstsecond');
  });

  it('a gzip name ends after 64 KiB', () => {
    const named = (name: Uint8Array) => join(empty.gzip.subarray(0, 3), [8], empty.gzip.subarray(4, 10), name, [0], pack('named').subarray(10));
    expect(contentOf(named(times(40_000, 'n')))).toBe('named');
    expect(() => open(named(times(400_000, 'n')))).toThrow('Its gzip data is damaged.');
  });
});

describe('a packed file is unpacked in short steps', () => {
  // blocks per step. a reader can ask for the next one mid-step.
  const longest = (data: Uint8Array, steps: number[] = []) => {
    const packed = pack(data);
    return longestStep((function* () {
      yield* (yield* new Levels(sourceOf(packed), 'sample').at(steps))!.list();
    })());
  };

  it('one that begins like an lzma file', () => {
    expect(longest(join([0x5d, 0, 0, 128, 0], times(8, [255]), zeros(6 * MIB)))).toBeLessThan(3);
  });

  it('a gzip name without an end', () => {
    const data = join(empty.gzip.subarray(0, 3), [8], empty.gzip.subarray(4, 10), times(6 * MIB, 'n'));
    const lengths = made('Uint8Array');
    expect(() => open(pack(data))).toThrow('Its gzip data is damaged.');
    expect(lengths.filter((length) => length === MIB)).toHaveLength(1);
  });

  it('one that holds a small packed file with something behind it', () => {
    const data = pack(join(pack('small'), 'x'.repeat(5 * MIB)));
    const archive = open(data);
    const lengths = made('Uint8Array');
    expect(archive.content(0).packed).toBeUndefined();
    expect(lengths).not.toContain(MIB);
  });

  it('text that writes down bytes', () => {
    const line = (from: number) => {
      const all = [255, from >> 8, from & 255, 0, ...Array<number>(255).fill(7)];
      return ':' + Buffer.from([...all, -all.reduce((a, b) => a + b, 0) & 255]).toString('hex').toUpperCase() + '\r\n';
    };
    const lines = Array.from({ length: 9000 }, (_, i) => line(i % 257 * 255)).join('') + lastRecord;
    expect(lines.length).toBeGreaterThan(4 * MIB);
    expect(longest(join(lines))).toBeLessThan(3);
  });

  it('one that is searched for files', () => {
    expect(longest(join(times(6 * MIB, 'x'), elf(200)), [0])).toBeLessThan(3);
  });

  // keeps two blocks of unpacked data.
  const packedIn = (format: Format, packed: Uint8Array): Archive => Reflect.construct(Archive, [format, 'sample', sourceOf(packed), new Room(2, packed.length)]);

  it('one that is searched for files, with a program whose table stands far behind it', () => {
    const program = elf(200);
    new DataView(program.buffer).setUint32(32, 5 * MIB, true);
    const outer = packedIn(gzip, pack(join('in front', program, zeros(6 * MIB))));
    expect(longestStep((function* () {
      yield* outer.list();
      yield* (yield* outer.enter(0, true))!.list();
    })())).toBeLessThan(3);
  });

  const one = Uint8Array.of(1);
  const large = zeros(6 * MIB);
  // smaller files have their tail read in one go.
  const larger = zeros(17 * MIB);
  const zipped = (...files: [name: string, mode: number, data: Uint8Array][]) => {
    let at = 0;
    const [starts, rows] = [[], []] as Uint8Array[][];
    for (const [name, mode, data] of files) {
      const common = numbers([2, 10], [2, 0], [2, 0], [4, 0], [4, zlib.crc32(data)], [4, data.length], [4, data.length], [2, 1], [2, 0]);
      starts.push(join('PK\x03\x04', common, name), data);
      rows.push(join('PK\x01\x02', [20, 3], common, zeros(6), numbers([4, mode * 65536], [4, at]), name));
      at += 31 + data.length;
    }
    return join(...starts, ...rows, 'PK\x05\x06', zeros(4), numbers([2, files.length], [2, files.length], [4, 47 * files.length], [4, at], [2, 0]));
  };
  const sevenZip = (...blocks: [letter: string, data: Uint8Array, link?: boolean][][]) => {
    const sizes = (parts: Uint8Array[]) => parts.flatMap(({ length }) => [0xe0 | length >> 24, length & 255, length >> 8 & 255, length >> 16 & 255]);
    const [files, count] = [blocks.flat(), blocks.length];
    const plain = blocks.map((block) => join(...block.map(([, data]) => data)));
    const packed = plain.map((data) => new Uint8Array(zlib.deflateRawSync(data, { level: 0 })));
    const parts = blocks.flatMap((block) => block.slice(1).map((_, i) => block[i][1]));
    const list = join([1, 4, 6, 0, count, 9, ...sizes(packed), 0, 7, 11, count, 0, ...blocks.flatMap(() => [1, 3, 4, 1, 8]), 12, ...sizes(plain), 0],
      [8, 13, ...blocks.map(({ length }) => length), 9, ...sizes(parts), 0, 0, 5, files.length], [17, 1 + 4 * files.length, 0], ...files.map(([letter]) => letter + '\0\0\0'),
      [21, 2 + 4 * files.length, 1, 0, ...files.flatMap(([, , link]) => [0, 0x80, 0xff, link ? 0xa1 : 0x81]), 0, 0]);
    const start = numbers([8, join(...packed).length], [8, list.length], [4, crc32(list)]);
    return join('7z', [0xbc, 0xaf, 0x27, 0x1c, 0, 4], numbers([4, crc32(start)]), start, ...packed, list);
  };
  const cabinet = (...files: Uint8Array[]) => {
    const folders = files.map((data) => Array.from({ length: Math.ceil(data.length / 32768) }, (_, i) => data.subarray(i * 32768, (i + 1) * 32768)));
    const bodies = folders.map((blocks) => join(...blocks.flatMap((block) => [numbers([4, 0], [2, block.length], [2, block.length]), block])));
    const list = files.map(({ length }, i) => join(numbers([4, length], [4, 0], [2, i], [6, 0]), [97 + i, 0]));
    let at = 36 + 8 * files.length;
    const rows = folders.map(({ length }, i) => numbers([4, (at += bodies[i].length) - bodies[i].length], [2, length], [2, 0]));
    return join('MSCF', zeros(4), numbers([4, at + join(...list).length], [4, 0], [4, at], [4, 0], [2, 0x103], [2, files.length], [2, files.length], [6, 0]), ...rows, ...bodies, ...list);
  };
  const cpio = (name: string) => {
    const head = join('070701', ...[1, 0o100644, 0, 0, 1, 0, 0, 0, 0, 0, 0, name.length + 1, 0].map((value) => value.toString(16).padStart(8, '0')), name);
    return join(head, zeros(4 - head.length % 4));
  };
  const universal = () => {
    const slice = (type: number, size: number) => join(numbers([4, 0xfeedfacf], [4, type]), zeros(size - 8));
    const row = (type: number, at: number, size: number) => numbers([-4, type], [-4, 0], [-4, at], [-4, size], [-4, 0]);
    return join(numbers([-4, 0xcafebabe], [-4, 2]), row(0x01000007, 48, large.length), row(0x0100000c, 48 + large.length, 64), slice(0x01000007, large.length), slice(0x0100000c, 64));
  };
  const ends: [string, () => Uint8Array, names: string[]][] = [
    ['a zip file', () => zipped(['a', 0o100644, large], ['b', 0o100644, one], ['c', 0o100644, large]), ['a', 'b', 'c']],
    ['a 7z file', () => sevenZip([['a', large]], [['b', one]], [['c', large]]), ['a', 'b', 'c']],
    ['a cabinet', () => cabinet(large, one, large), ['a', 'b', 'c']],
    ['a package', () => join(samples.rpm({ a: one }, zeros(0), { bare: true }), large), ['a']],
    ['a disc image', () => samples.disc({ a: large, 'folder/b': one }, { starter: large }), ['a', 'folder/b', '[boot]/1.img']],
    ['a squashfs image', () => samples.squashfs({ a: times(large.length, 'a'), b: one, c: times(large.length, 'c') }, 1, (data) => data), ['a', 'b', 'c']],
    ['a start image', () => join(cpio('a'), cpio('TRAILER!!!'), 'more', larger), ['a', 'rest']],
    ['an android boot image', () => samples.androidBoot(0, { kernel: large, ramdisk: one }), ['kernel', 'ramdisk']],
    ['an android vendor boot image', () => samples.vendorBoot({ ramdisk: large, dtb: one }), ['vendor_ramdisk', 'dtb']],
    ['a universal file', universal, ['x86-64', 'ARM64']],
    ['a uf2 file', () => samples.uf2([{ address: 0, data: larger }], undefined, 476), ['sample.bin']],
    ['a dfu file', () => samples.dfuse([{ name: '', parts: [{ address: 0, data: larger }, { address: 2 ** 25, data: one }] }]), ['sample.bin']],
    ['a sparse image', () => join(samples.sparseImage(join(times(large.length >> 3, '12345678'), zeros(4096))), large), ['sample']],
  ];

  it.each(ends)('%s, whether its size is known or not', (_, make, names) => {
    const data = make();
    for (const [format, packed] of [[gzip, pack(data)], [lz4, lz4Frame(data, { sums: false })]] as const) {
      const outer = packedIn(format, packed);
      let archive: Archive;
      expect(longestStep((function* () {
        archive = yield* outer.unwrapped();
        yield* archive.list();
        yield archive.content(0).packed;
        yield* archive.identify();
        for (let i = archive.members.length; i--;) {
          yield* archive.reach(i);
          yield* archive.content(i).unpack();
        }
      })())).toBeLessThan(3);
      expect(archive!.members.map(({ name }) => name)).toEqual(names);
    }
  });

  it.each([false, true])('a zip file with many ends that point far back and lead nowhere, with a longer record: %s', (longer) => {
    const from = 2 * MIB;
    const start = join('PK\x03\x04', zeros(from - 4), 'PK\x06\x06', zeros(28), numbers([8, 1], [8, from - 4096], [8, 4096]), zeros(18 * MIB));
    const ends = Array.from({ length: 10 }, (_, i) => {
      if (longer) return join('PK\x06\x07', numbers([4, 0], [8, from], [4, 1]), 'PK\x05\x06', zeros(6), numbers([2, 0xffff], [10, 0]));
      const list = i % 2 ? 4096 : start.length - 100;
      return join('PK\x05\x06', zeros(6), numbers([2, 1], [4, start.length + 22 * i - list], [4, list], [2, 0]));
    });
    const outer = packedIn(gzip, pack(join(start, ...ends)));
    const lengths = made('Uint8Array');
    expect(() => finish((function* () { yield* (yield* outer.unwrapped()).list(); })())).toThrow('The directory of this zip file is damaged.');
    expect(lengths.filter((length) => length === MIB).length).toBeLessThan(2.5 * start.length / MIB);
  });

  it('a 7z file whose packed list lies far in front of its end', () => {
    const packed = [...zlib.deflateRawSync(Uint8Array.of(1, 0))];
    const list = join([23, 6, 0xe0, ...[0, 8, 16].map((bits) => large.length >> bits & 255), 1, 9, packed.length, 0, 7, 11, 1, 0, 1, 3, 4, 1, 8, 12, 2, 0, 0]);
    const start = numbers([8, 40 * MIB], [8, list.length], [4, crc32(list)]);
    const data = join('7z', [0xbc, 0xaf, 0x27, 0x1c, 0, 4], numbers([4, crc32(start)]), start, large, packed, zeros(34 * MIB - packed.length), list);
    expect(open(data).members).toEqual([]);
    const lengths = made('Uint8Array');
    expect(() => finish(packedIn(gzip, pack(data)).unwrapped())).toThrow('The directory of this 7z file is damaged.');
    expect(lengths.filter((length) => length === MIB).length).toBeLessThan(45);
  });

  it('where the links of a 7z file lead, behind all that is packed with them', () => {
    const archive = Archive.open(sourceOf(sevenZip([['a', larger], ['b', join('a'), true], ['c', join('b'), true]])), 'sample')!;
    expect(longestStep(archive.list())).toBeLessThan(3);
    expect(archive.members.map(({ link }) => link)).toEqual([undefined, 'a', 'b']);
  });

  it('a zip file that is too large to be held, with links all over it', () => {
    const link = (name: string): Parameters<typeof zipped>[number] => [name, 0o120777, join('to ' + name)];
    const inner = zipped(['g', 0o100644, one]);
    const data = zipped(['a', 0o100644, large], link('b'), ['c', 0o100644, large], link('d'), ['i', 0o100644, inner], ['e', 0o100644, large], link('f'));
    const outer = packedIn(gzip, pack(data));
    let archive: Archive;
    const lengths = made('Uint8Array');
    expect(longestStep((function* () {
      archive = yield* outer.unwrapped();
      yield* archive.list();
    })())).toBeLessThan(3);
    expect(archive!.members.map(({ link }) => link)).toEqual([undefined, 'to b', undefined, 'to d', undefined, undefined, 'to f']);
    expect(lengths.filter((length) => length === MIB).length).toBeLessThan(2.5 * data.length / MIB);
    expect(longestStep(archive!.enter(4))).toBeLessThan(3);
  });

  it('two that look at the files at the same time leave none out', () => {
    const data = sevenZip(...['a', 'b', 'c', 'd'].map((letter): [string, Uint8Array][] => [[letter, elf(200)]]));
    for (let steps = 1, done: boolean | undefined; !done; steps++) {
      const archive = Archive.open(sourceOf(data), 'sample')!;
      finish(archive.list());
      const [first, second] = [archive.identify(), archive.identify()];
      first.next();
      for (let i = 0; i < steps; i++) ({ done } = second.next());
      finish(first);
      expect(archive.members.map((_, i) => archive.row(i).kind?.program)).toEqual([true, true, true, true]);
    }
  });
});

describe('a packed file that breaks off', () => {
  const start = samples.disc({ a: join('inside') });
  const disc = join(start, zeros(20 * MIB - start.length));
  const images: [string, () => Uint8Array][] = [
    ['a sparse image', () => join(numbers([4, 0xed26ff3a], [2, 1], [2, 0], [2, 28], [2, 12], [4, 4096], [4, disc.length / 4096], [4, 1], [4, 0], [2, 0xcac1], [2, 0], [4, disc.length / 4096], [4, 12 + disc.length]), disc)],
    ['a dfu file', () => samples.dfuse([{ name: '', parts: [{ address: 0, data: disc }] }])],
  ];
  it.each(images)('the disc in %s opens when only bytes at the end of it are missing', (_, make) => {
    expect(contentOf(lz4Frame(make()).subarray(0, -1000))).toBe('inside');
  });
});

describe('text that writes down bytes', () => {
  const plain = 'Its lines differ too much in how they are written. An edited copy can only be exported as plain bytes.';
  const placeOf = (data: string) => {
    const archive = open(join(data));
    return { image: whole(archive.content(0).unpack()), text: archive.placement(0)!.text, notes: archive.notes };
  };

  it('its remarks are kept as long as they take little memory', () => {
    const few = placeOf(record + '\n'.repeat(1000) + lastRecord);
    expect(few).toEqual({ image: Uint8Array.of(1), text: { form: 'ihex', end: '\r\n', lower: false, items: [[0, 0, 1, 1], '\n'.repeat(1000) + lastRecord] }, notes: [] });
    expect(placeOf(record + '\n'.repeat(600_000) + lastRecord)).toEqual({ image: Uint8Array.of(1), text: undefined, notes: [plain] });
  });

  it('its lines that differ from the first one are kept as long as they take little memory', () => {
    const lines = (count: number, blanks: number) => Array.from({ length: count }, (_, i) => {
      const at = i.toString(16).padStart(8, '0');
      const sum = Buffer.from(at, 'hex').reduce((a, b) => a + b, 6 + 7);
      return `S306${at}07${(~sum & 255).toString(16).padStart(2, '0')}`.toUpperCase() + (i ? ' '.repeat(blanks) + '\n' : '\n');
    }).join('') + 'S70500000000FA\n';
    const few = placeOf(lines(3000, 1));
    expect([few.image.length, few.text?.items.length, few.notes]).toEqual([3000, 3001, []]);
    expect(placeOf(lines(4500, 3900))).toEqual({ image: new Uint8Array(4500).fill(7), text: undefined, notes: [plain] });
  });

  it('a packed one with 4 MiB of nothing but remarks is damaged', () => {
    const remarks = (';'.repeat(4000) + '\n').repeat(1100);
    expect(() => contentOf(pack(record + remarks + lastRecord))).toThrow('A long part of it has no records.');
    expect(contentOf(join(record + remarks + lastRecord))).toBe('\x01');
  });

  it('its pieces share their memory', () => {
    const count = (pieces: number) => {
      const lines = Array.from({ length: pieces }, (_, i) => {
        const all = [1, i * 2 >> 8, i * 2 & 255, 0, 5];
        return ':' + Buffer.from([...all, -all.reduce((a, b) => a + b, 0) & 255]).toString('hex') + '\n';
      });
      const data = join(...lines, lastRecord);
      const lengths = made('Uint8Array');
      expect(open(data).placement(0)!.regions).toHaveLength(pieces);
      vi.unstubAllGlobals();
      return lengths.length;
    };
    expect(count(4000)).toBeLessThan(count(100) + 100);
  });

  it('a long line can follow a short one', () => {
    const line = (size: number) => Array(size).fill('07').join(' ') + '\n';
    expect(contentOf(join('@1000\n', line(4), line(1200), line(1300), 'q\n'))).toBe('\x07'.repeat(2504));
  });

  it('a layout of somebody else writes no more than such a file can hold', () => {
    const layout = (items: TextLayout['items'], end = '\r\n') => ({ form: 'ihex', end, items });
    const all: TextLayout['items'][number] = [0, 0, 16, 4096];
    expect(isLayout(layout(Array(100).fill(all)), 65536)).toBe(true);
    expect(isLayout(layout(Array(1600).fill(all)), 65536)).toBe(false);
    expect(isLayout(layout([[0, 0, 1, 65536]], ' '.repeat(4000)), 65536)).toBe(true);
    expect(isLayout(layout([[0, 0, 1, 65536]], ' '.repeat(4090)), 65536)).toBe(false);
    expect(isLayout(layout([[0, 0, 16, 4096]], ' '.repeat(5000)), 65536)).toBe(false);
  });
});

describe('a file that takes far more memory than its size', () => {
  // the last 512 bytes repeat the first, further back than is kept unasked.
  const size = 2 ** 28 + MIB;
  const repeated = (start: Uint8Array) => join([0x28, 0xb5, 0x2f, 0xfd, 0, 0x91], numbers([3, start.length << 3]), start, times(size >> 17, [2, 0, 16, 0]),
    [11 << 3 | 5, 0, 0], [0, 1, 0x54, 0, 28, 44], numbers([5, 2 ** 36 + (size + start.length + 3 - 2 ** 28) * 256 + 512 - 259]));
  const far = repeated(join(header('twice', 0), header('zeros', size)));

  it('no more than 256 MiB of a window are kept until somebody agrees', () => {
    const lengths = made('Uint8Array');
    const archive = finish(new Levels(sourceOf(far), 'far.tar.zst').at([]))!;
    for (let i = 0; i < 2; i++) expect(() => finish(archive.list())).toThrow(expect.objectContaining({ code: 'too-large', packed: far.length }));
    expect(Math.max(...lengths)).toBe(2 ** 28 + MIB / 2);
    finish(agreeing(archive.list()));
    expect(archive.members.map(({ name, size }) => [name, size])).toEqual([['twice', 0], ['zeros', size], ['twice', 0]]);
    expect(archive.notes).toEqual([]);
  });

  it.each([true, false])('all of a 7z file is known when somebody agrees later, with a link in it: %s', (linked) => {
    const packed = repeated(join(elf(412), 'to'.padEnd(100, '.')));
    const long = (value: number) => [0xf0, ...numbers([4, value])];
    const sizes = [412, 100, size, 412, 100];
    const list = join([1, 4, 6, 0, 1, 9, ...long(packed.length), 0, 7, 11, 1, 0, 1, 4, 4, 0xf7, 0x11, 1, 12, ...long(size + 1024), 0, 8, 13, 5, 9, ...sizes.slice(0, -1).flatMap(long), 0, 0],
      [5, 5, 17, 21, 0], ...['a', 'b', 'c', 'd', 'e'].map((letter) => letter + '\0\0\0'), [21, 22, 1, 0, ...sizes.flatMap((_, i) => [0, 0x80, 0xff, linked && i === 4 ? 0xa1 : 0x81]), 0, 0]);
    const start = numbers([8, packed.length], [8, list.length], [4, crc32(list)]);
    const archive = finish(new Levels(sourceOf(join('7z', [0xbc, 0xaf, 0x27, 0x1c, 0, 4], numbers([4, crc32(start)]), start, packed, list)), 'far.7z').at([]))!;
    const look = function* () {
      yield* archive.list();
      yield* archive.identify();
    };
    // listing asks to keep more, a plain look skips that.
    if (linked) expect(() => finish(look())).toThrow(Growth);
    else finish(look());
    expect(archive.members.length && archive.row(3).kind).toBeFalsy();
    finish(agreeing(look()));
    expect(archive.row(3).kind).toMatchObject({ program: true });
    expect(archive.members[4].link).toBe(linked ? 'to'.padEnd(100, '.') : undefined);
  });

  it('is measured by the file that all of it comes from', () => {
    expect(originOf(part(sourceOf(zeros(1000)), 10, 20))).toBe(1000);
    const data = pack(join(header('zeros', 20 * MIB), zeros(20 * MIB + 1024)));
    expect(open(data).content(0)).toMatchObject({ size: 20 * MIB, packed: data.length });
  });

  it('somebody who agrees is not asked again because another one left shortly before', () => {
    const begun = () => finish(new Levels(sourceOf(far), 'far.tar.zst').at([]))!;
    const list = begun().list();
    let steps = 0;
    expect(() => { for (; !list.next().done; steps++); }).toThrow(Growth);
    const archive = begun();
    const left = archive.list();
    for (let i = 0; i < steps; i++) left.next();
    finish(agreeing(archive.list()));
    expect(archive.members.map(({ name }) => name)).toEqual(['twice', 'zeros', 'twice']);
  });

  it('a text of a million pieces is opened when somebody agrees', () => {
    const data = pack(record.repeat(1_050_000) + lastRecord);
    const levels = new Levels(sourceOf(data), 'a.hex.gz');
    expect(() => finish(levels.at([]))).toThrow(Growth);
    expect(text(whole(finish(agreeing(levels.at([])))!.content(0).unpack()))).toBe('\x01');
  });

  it('the page asks before it goes on, and only once', async () => {
    const answers: Answer[] = [];
    let heard = () => undefined as void;
    const self = { postMessage(answer: Answer) { answers.push(answer); heard(); }, onmessage: undefined as unknown as (event: { data: unknown }) => Promise<void> };
    vi.stubGlobal('self', self);
    vi.resetModules();
    await import('../containers.worker');
    void self.onmessage({ data: new File([far], 'far.tar.zst') });
    let id = 0;
    const next = async () => {
      for (;;) {
        const answer = answers.shift();
        if (answer && !('progress' in answer)) return answer;
        if (!answer) await new Promise<void>((resolve) => { heard = resolve; });
      }
    };
    const ask = <Name extends keyof Requests>(name: Name, ...args: Parameters<Requests[Name]>) => {
      void self.onmessage({ data: { id: ++id, name, args } });
      return next();
    };
    const say = (name: 'stop' | 'go on') => {
      void self.onmessage({ data: { id, name } });
      return next();
    };
    const question = { grows: { size: expect.any(Number), packed: far.length } };
    expect(await ask('list', [])).toEqual({ id: 1, ...question });
    expect(await say('stop')).toEqual({ id: 1, error: 'Stopped.', code: 'cancelled' });
    expect(await ask('list', [])).toEqual({ id: 2, ...question });
    expect(await say('go on')).toEqual({ id: 2, value: expect.objectContaining({ format: 'Tar', notes: [], total: 3 }) });
    expect(await ask('unpack', [], 2, 1 << 30)).toEqual({ id: 3, value: expect.objectContaining({ name: 'twice', blob: expect.any(Blob) }) });
  });
});

describe('a file that is searched for others', () => {
  const noise = 'nothing that is known. ';

  it('beginnings that lead nowhere are given up, and the list says so', () => {
    const program = elf(200);
    // each scans all that follow to the same end.
    const broken = times(2000, empty.bzip2(1));
    const { disk, source } = onDisk(join(noise, pack('first'), noise, broken, noise, program, noise));
    const archive = Archive.search(source, 'flash.bin');
    finish(archive.list());
    expect(disk.bytes).toBeLessThan(500 * source.size);
    finish(archive.list());
    expect(archive.notes).toEqual(['Only a part of this file was searched for archives.']);
    expect(archive.members.map(({ name }) => name.replace(/^\S+ /, ''))).toEqual(['Gzip', expect.stringMatching(/^ELF/)]);
  });

  it('is no container for the server afterwards', async () => {
    const file = { place: fileURLToPath(import.meta.url), name: 'flash.bin', source: () => sourceOf(join(noise, pack('first'), noise)) } as Parameters<Members['open']>[0];
    const open = (steps: number[], search?: boolean) => members.open(file, steps, async (work) => finish(work), search);
    const members = new Members();
    expect(await open([])).toBeUndefined();
    expect(await open([], true)).toMatchObject({ members: [{}] });
    expect(await open([])).toBeUndefined();
    expect(await open([0])).toMatchObject({ format: { id: 'gzip' } });
  });

  it('a few of them say nothing', () => {
    const cut = pack('cut off').subarray(0, 16);
    const archive = Archive.search(sourceOf(join(noise, cut, noise, times(20, empty.bzip2(1)), noise, pack('whole'))), 'flash.bin');
    finish(archive.list());
    expect(archive.notes).toEqual([]);
    expect(archive.members).toHaveLength(1);
  });
});

describe('files beside a program', () => {
  it('nobody unpacks where the links of a zip file lead when it is looked at for a pack', () => {
    const packed = new Uint8Array(zlib.deflateRawSync('target'));
    const field = (...pairs: [number, number][]) => numbers(...pairs);
    const common = [[2, 20], [2, 0], [2, 8], [4, 0], [4, crc32(join('target'))], [4, packed.length], [4, 6], [2, 1], [2, 0]] as [number, number][];
    const start = join(field([4, 0x04034b50], ...common), 'a', packed);
    const list = times(300, join(field([4, 0x02014b50], [2, 0x0314], ...common, [2, 0], [2, 0], [2, 0], [4, 0xa1ff0000], [4, 0]), 'a'));
    const data = join(start, list, field([4, 0x06054b50], [4, 0], [2, 300], [2, 300], [4, list.length], [4, start.length], [2, 0]));
    const links = [...openZip(sourceOf(data)).members()];
    expect(links).toHaveLength(300);
    expect(links[0]!.link).toBe('target');
    const lengths = made('Uint8Array');
    expect(isReferenceData('a.zip', data)).toBe(false);
    expect(lengths.length).toBeLessThan(100);
  });

  const words = (...values: number[]) => numbers(...values.map((value): [number, number] => [4, value]));
  const large = (...values: number[]) => new Uint8Array(Buffer.concat(values.map((value) => Buffer.from([value >>> 24, value >> 16 & 255, value >> 8 & 255, value & 255]))));

  it('a universal debug file has up to 44 parts', () => {
    const thin = (uuid: number) => join(words(0xfeedfacf, 0x0100000c, 0, 10, 2, 48, 0, 0), words(0x1b, 24), times(16, [uuid]), words(0x19, 24), '__DWARF', zeros(9));
    const [other, own] = [thin(1), thin(2)];
    const universal = (count: number) => {
      const start = 8 + 20 * count;
      return join(large(0xcafebabe, count), ...Array.from({ length: count }, (_, i) => large(0x0100000c, 0, i < count - 1 ? start : start + other.length, other.length, 0)), other, own);
    };
    const match = (count: number) => matchDebugFile(FileBytes.of(own), universal(count)).data;
    expect(match(44)).toEqual(own);
    expect(() => match(45)).toThrow('belongs to another build');
  });

  it('a windows program names its debug file in one of its first sections', () => {
    const program = (sections: number) => {
      const start = 512 + 40 * sections;
      const data = Buffer.alloc(start + 8192 + 64);
      const optional = 88;
      const tables = optional + 112;
      data.write('MZ');
      data.writeUInt32LE(64, 60);
      data.write('PE\0\0', 64);
      data.writeUInt16LE(sections, 70);
      data.writeUInt16LE(512 - optional, 84);
      data.writeUInt16LE(0x20b, optional);
      data.writeUInt32LE(16, tables - 4);
      data.writeUInt32LE(0x1000, tables + 48);
      data.writeUInt32LE(4096, tables + 52);
      // only the last section has the directory.
      for (let i = 0; i < sections; i++) data.set(words(4096, 0x1000, 4096, i < sections - 1 ? start : start + 4096), 512 + 40 * i + 8);
      data.writeUInt32LE(2, start + 4096 + 12);
      data.writeUInt32LE(start + 8192, start + 4096 + 24);
      data.write('RSDS', start + 8192);
      data.write('app.pdb', start + 8192 + 24);
      return FileBytes.of(new Uint8Array(data));
    };
    expect(wantedDebug(program(3)).name).toBe('app.pdb');
    expect(wantedDebug(program(1000)).name).toBeNull();
  });
});

it('lzma2 takes no larger tables than its description allows', () => {
  // all zero bits give a zero byte whatever the tables.
  const unpack = (properties: number) => whole(unlzma2(new Input(sourceOf(join([0xe0, 0, 0, 0, 5, properties], zeros(6), [0]))), 4096));
  expect(unpack(2 * 45 + 3)).toEqual(zeros(1));
  expect(unpack(4 * 9)).toEqual(zeros(1));
  expect(() => unpack(4 * 9 + 8)).toThrow('Its lzma data is damaged.');
});
