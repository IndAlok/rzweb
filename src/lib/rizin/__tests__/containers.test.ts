import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi, type TestContext } from 'vitest';
import { zipSync } from 'fflate';
import { Archive, type Step } from '../../../../mcp/src/containers/archive';
import { Input, type Chunks } from '../../../../mcp/src/containers/bytes';
import { bunzip2 } from '../../../../mcp/src/containers/bzip2';
import { Crc64, crc32, Xxh32, Xxh64, type Checksum } from '../../../../mcp/src/containers/checksums';
import { Room, whole } from '../../../../mcp/src/containers/container';
import { inflate } from '../../../../mcp/src/containers/inflate';
import { lookAt } from '../../../../mcp/src/containers/look';
import { unxz } from '../../../../mcp/src/containers/xz';
import type { ByteSource } from '../../../../mcp/src/fileBytes';
import { ToolError } from '../../../../mcp/src/toolError';
import * as samples from './helpers/containerSamples';

const sourceOf = (data: Uint8Array): ByteSource => ({ data, size: data.length, read: (at, target) => target.set(data.subarray(at, at + target.length)) });
const slowSource = (data: Uint8Array): ByteSource => ({ size: data.length, read: (at, target) => target.set(data.subarray(at, at + target.length)) });
const finish = <T>(work: Generator<undefined, T, void>) => {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
};
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const bytesOf = (value: string) => new TextEncoder().encode(value);

function open(data: Uint8Array | ByteSource, name = 'sample', steps: Step[] = []) {
  let archive = Archive.open(data instanceof Uint8Array ? sourceOf(data) : data, name)!;
  expect(archive, name).toBeDefined();
  archive = finish(archive.unwrapped());
  finish(archive.list());
  for (const step of steps) {
    archive = finish(finish(archive.enter(archive.resolve(step)))!.unwrapped());
    finish(archive.list());
  }
  return archive;
}

function contents(archive: Archive) {
  return Object.fromEntries(archive.members.flatMap(({ name, kind, closed }, i) => kind === 'device' || closed ? []
    : [[name.replace(/^\.\//, ''), whole(archive.content(archive.resolve(i)).unpack(), 1 << 28)]]));
}

let seed = 7;
const random = (limit: number) => {
  seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0;
  return ((seed ^ seed >>> 13) >>> 0) % limit;
};
const noise = (size: number) => Uint8Array.from({ length: size }, () => random(256));
const program = new Uint8Array(readFileSync(process.execPath).subarray(0, 60000));
const files: samples.Files = {
  'bin/program': program, 'data/noise': noise(5000), 'data/numbers.txt': bytesOf(Array.from({ length: 9000 }, (_, i) => i).join('\n')),
  empty: new Uint8Array(0), one: Uint8Array.of(120), 'data/gr\u00fc\u00dfe.txt': bytesOf('gr\u00fc\u00dfe'),
};
const links = { 'bin/link': '../one' };

const needs = (skip: TestContext['skip'], ...tools: string[]) => {
  for (const tool of tools) skip(Boolean(spawnSync(tool, ['--help'], { stdio: 'ignore' }).error), tool + ' is not installed');
};
let folder = '';
let tree = '';
beforeAll(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'rzweb-containers-'));
  tree = path.join(folder, 'tree');
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(tree, name)), { recursive: true });
    writeFileSync(path.join(tree, name), data);
  }
  symlinkSync('../one', path.join(tree, 'bin/link'));
  linkSync(path.join(tree, 'one'), path.join(tree, 'same'));
  writeFileSync(path.join(tree, 'holes'), 'begin');
  truncateSync(path.join(tree, 'holes'), 3_000_000);
  chmodSync(path.join(tree, 'one'), 0o755);
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const shell = (command: string) => {
  execFileSync('bash', ['-c', 'set -e; ' + command], { cwd: tree, env: { ...process.env, OUT: folder }, stdio: ['ignore', 'pipe', 'pipe'] });
};
const made = (name: string) => new Uint8Array(readFileSync(path.join(folder, name)));
const expected = (): samples.Files => ({ ...files, holes: new Uint8Array(readFileSync(path.join(tree, 'holes'))) });

function same(found: samples.Files, wanted: samples.Files) {
  for (const [name, data] of Object.entries(wanted)) {
    expect(found[name]?.length, name).toBe(data.length);
    expect(Buffer.compare(Buffer.from(found[name]), Buffer.from(data)), name).toBe(0);
  }
}

describe('checksums', () => {
  const sum = (kind: Checksum, data: Uint8Array) => {
    for (let at = 0, step = 1; at < data.length; at += step, step = step * 3 % 97 + 1) kind.update(data.subarray(at, at + step));
    return Buffer.from(kind.digest()).toString('hex');
  };
  it('match the published check values', () => {
    const digits = bytesOf('123456789');
    expect(crc32(digits)).toBe(0xcbf43926);
    expect(crc32(program)).toBe(zlib.crc32(program));
    expect(sum(new Crc64(), digits)).toBe('fa3919dfbbc95d99');
    expect(sum(new Xxh32(), new Uint8Array(0))).toBe('055dcc02');
    expect(sum(new Xxh32(), program)).toBe(Buffer.from(samples.numbers([4, samples.xxh32(program)])).toString('hex'));
    expect(sum(new Xxh64(), new Uint8Array(0))).toBe('99e9d85137db46ef');
    expect(sum(new Xxh64(), bytesOf('Nobody inspects the spammish repetition'))).toBe('f18b378a3ca8cefb');
  });

  it('are the same in safari 14, which has no arrays of 64-bit numbers', () => {
    const native = sum(new Xxh64(), program);
    vi.stubGlobal('BigUint64Array', undefined);
    try {
      expect(sum(new Xxh64(), program)).toBe(native);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('decoders', () => {
  it('inflate every kind of block, also from a source that is asked piece by piece', () => {
    for (const strategy of [zlib.constants.Z_DEFAULT_STRATEGY, zlib.constants.Z_FIXED, zlib.constants.Z_HUFFMAN_ONLY, zlib.constants.Z_RLE]) {
      for (const level of [0, 1, 9]) {
        const packed = new Uint8Array(zlib.deflateRawSync(program, { level, strategy }));
        for (const source of [sourceOf(packed), slowSource(packed)]) expect(Buffer.compare(Buffer.from(whole(inflate(new Input(source)))), Buffer.from(program))).toBe(0);
      }
    }
  });

  it('go on after a jump back in a file that is unpacked while it is read', () => {
    const data = new Uint8Array(5_000_000).map((_, i) => i >> 12 ^ i);
    let started = 0;
    const packed = new Uint8Array(zlib.deflateRawSync(data));
    const source = new Room(2).hold({
      *unpack(): Chunks {
        started++;
        yield* inflate(new Input(sourceOf(packed)));
      },
    });
    const read = (at: number) => {
      const target = new Uint8Array(1000);
      source.read(at, target);
      expect(Buffer.compare(Buffer.from(target), Buffer.from(data.subarray(at, at + 1000)))).toBe(0);
    };
    [0, 1_500_000, 4_000_000, 3_999_500, 10].forEach(read);
    expect([source.size, started]).toEqual([data.length, 2]);
    expect(() => source.read(data.length - 10, new Uint8Array(20))).toThrow(/cut off/);
  });

  it('refuses an xz filter that names more properties than its header has', () => {
    const sum = (part: Uint8Array) => { const out = Buffer.alloc(4); out.writeUInt32LE(crc32(part)); return out; };
    const flags = Uint8Array.of(0, 0), header = Uint8Array.of(2, 0, 33, 0xff, 0xff, 0xff, 0xff, 0x7f);
    const packed = Buffer.concat([Uint8Array.of(0xfd, 0x37, 0x7a, 0x58, 0x5a, 0), flags, sum(flags), header, sum(header)]);
    expect(() => whole(unxz(new Input(sourceOf(packed))))).toThrow(/damaged/);
  });

  it('read several streams in a row, filters and every checksum', ({ skip }) => {
    needs(skip, 'xz', 'bzip2');
    const run = (tool: string, args: string[], input: Uint8Array) => new Uint8Array(execFileSync(tool, args, { input, maxBuffer: 1 << 26 }));
    for (const check of ['none', 'crc32', 'crc64', 'sha256']) {
      const packed = run('xz', ['-c', '--check=' + check], program);
      expect(Buffer.compare(Buffer.from(whole(unxz(new Input(sourceOf(packed))))), Buffer.from(program)), check).toBe(0);
    }
    for (const filter of ['x86', 'arm', 'armthumb', 'arm64', 'powerpc', 'ia64', 'sparc', 'delta=dist=4']) {
      const packed = run('xz', ['-c', '--' + filter, '--lzma2'], program);
      expect(Buffer.compare(Buffer.from(whole(unxz(new Input(sourceOf(packed))))), Buffer.from(program)), filter).toBe(0);
    }
    const twice = Buffer.concat([run('bzip2', ['-c'], program), run('bzip2', ['-c', '-1'], files['data/noise'])]);
    expect(whole(bunzip2(new Input(sourceOf(new Uint8Array(twice))))).length).toBe(program.length + 5000);
  });
});

describe('containers of common tools', () => {
  const list: [name: string, tools: string[], command: string, format?: string][] = [
    ['plain.zip', ['zip'], 'zip -qry $OUT/plain.zip .'],
    ['stored.zip', ['zip'], 'zip -qry0 $OUT/stored.zip .'],
    ['bzip2.zip', ['zip'], 'zip -qryZ bzip2 $OUT/bzip2.zip .'],
    ['streamed.zip', ['zip'], 'zip -qry - . | cat > $OUT/streamed.zip'],
    ['lzma.zip', ['7z'], '7z a -bso0 -snl -mm=LZMA $OUT/lzma.zip .'],
    ['deflate64.zip', ['7z'], '7z a -bso0 -snl -mm=Deflate64 $OUT/deflate64.zip .'],
    ...['ustar', 'pax', 'gnu', 'v7'].map((kind): [string, string[], string] => [kind + '.tar', ['tar'], `tar --format=${kind} -cf $OUT/${kind}.tar .`]),
    ['holes.tar', ['tar'], 'tar -S --format=gnu -cf $OUT/holes.tar .'],
    ...['0.0', '0.1', '1.0'].map((kind): [string, string[], string] => [`holes${kind}.tar`, ['tar'], `tar -S --format=pax --sparse-version=${kind} -cf $OUT/holes${kind}.tar .`]),
    ...['gz gzip', 'xz xz', 'bz2 bzip2', 'zst zstd'].map((kind): [string, string[], string, string] => {
      const [end, tool] = kind.split(' ');
      return ['all.tar.' + end, ['tar', tool], `tar -cf - . | ${tool} -c > $OUT/all.tar.${end}`, 'tar'];
    }),
    ...['newc', 'crc', 'odc', 'bin'].map((kind): [string, string[], string] => [kind + '.cpio', ['cpio'], `find . | cpio -o -H ${kind} > $OUT/${kind}.cpio 2>/dev/null`]),
    ['initrd', ['cpio', 'zstd'], '(echo ./one | cpio -o -H newc; find . | cpio -o -H newc | zstd -c) > $OUT/initrd 2>/dev/null', 'cpio'],
    ['lzma2.7z', ['7z'], '7z a -bso0 -snl $OUT/lzma2.7z .'],
    ['bcj2.7z', ['7z'], '7z a -bso0 -snl $OUT/bcj2.7z . -m0=bcj2 -m1=lzma -m2=lzma -m3=lzma -mb0:1 -mb0s1:2 -mb0s2:3'],
    ['mixed.7z', ['7z'], '7z a -bso0 -snl $OUT/mixed.7z . -m0=arm64 -m1=deflate -ms=off -mhc=off'],
  ];
  for (const [name, tools, command, format] of list) {
    it(name, ({ skip }) => {
      needs(skip, ...tools);
      shell(command);
      const data = made(name);
      skip(name === 'streamed.zip' && !Buffer.from(data).includes('PK\x05\x06'), 'the zip of ubuntu 24.04 writes no link into a pipe');
      const archive = open(slowSource(data), name);
      if (format) expect(archive.format.id).toBe(format);
      same(contents(archive), expected());
      expect(archive.notes).toEqual([]);
      const link = archive.members.findIndex((member) => /bin\/link$/.test(member.name));
      expect(archive.row(link).link).toBe('../one');
      if (format === undefined && name.endsWith('.cpio')) expect(text(whole(archive.content(link).unpack()))).toBe('../one');
      expect(text(whole(archive.content(archive.resolve(archive.members[link].name)).unpack()))).toBe('x');
    });
  }

  it('a debian package shows its files and its scripts', ({ skip }) => {
    needs(skip, 'dpkg-deb');
    const root = path.join(folder, 'package');
    mkdirSync(path.join(root, 'DEBIAN'), { recursive: true });
    mkdirSync(path.join(root, 'usr/bin'), { recursive: true });
    writeFileSync(path.join(root, 'DEBIAN/control'), 'Package: sample\nVersion: 1\nArchitecture: all\nMaintainer: a <a@b.c>\nDescription: b\n');
    writeFileSync(path.join(root, 'usr/bin/program'), program);
    chmodSync(path.join(root, 'DEBIAN'), 0o755);
    for (const packer of ['gzip', 'xz', 'zstd', 'none']) {
      execFileSync('dpkg-deb', ['-Z' + packer, '--root-owner-group', '-b', root, path.join(folder, 'a.deb')], { stdio: 'ignore' });
      const archive = open(made('a.deb'), 'a.deb');
      expect(archive.members.map(({ name }) => name).sort()).toEqual(['DEBIAN/control', 'usr/bin/program']);
      same(contents(archive), { 'usr/bin/program': program });
    }
  });

  it('an encrypted file is named and stays closed', ({ skip }) => {
    needs(skip, 'zip', '7z');
    shell('zip -qP secret $OUT/locked.zip one bin/program; 7z a -bso0 -psecret $OUT/locked.7z one; 7z a -bso0 -psecret -mhe=on $OUT/hidden.7z one');
    for (const name of ['locked.zip', 'locked.7z']) {
      const archive = open(made(name));
      expect(archive.row(0)).toMatchObject({ name: 'one', closed: 'It is encrypted.' });
      expect(() => archive.content(0)).toThrow('one can\'t be opened. It is encrypted.');
    }
    expect(() => open(made('hidden.7z'))).toThrow('Its list of files is encrypted.');
  });
});

const pack = (tool: string, ...args: string[]) => (data: Uint8Array) => new Uint8Array(execFileSync(tool, ['-c', ...args], { input: data, maxBuffer: 1 << 26 }));
const deflated = (data: Uint8Array) => new Uint8Array(zlib.deflateSync(data));

describe('containers written by their specification', () => {
  const discs: [string, Parameters<typeof samples.disc>[1]][] = [['unix names', { joliet: false, links }], ['windows names', { unix: false }], ['a file in several parts', { split: 20480 }]];
  it.each(discs)('disc image with %s', (_, options) => {
    const archive = open(slowSource(samples.disc(files, options)));
    expect(archive.format.id).toBe('iso');
    same(contents(archive), files);
    if (options?.links) expect(archive.row(archive.resolve('one')).name).toBe('one');
  });

  it('disc image with something to start from', () => {
    const archive = open(samples.disc({ one: files.one }, { starter: program.slice(0, 4096) }));
    same(contents(archive), { '[boot]/1.img': program.slice(0, 4096) });
  });

  it.each(['none', 'mszip', 'lzx'] as const)('cabinet with %s', (kind) => {
    for (const window of kind === 'lzx' ? [15, 18, 21] : [0]) {
      const archive = open(samples.cabinet(files, kind, { window, reserved: kind === 'mszip' ? 6 : 0 }));
      expect(archive.format.id).toBe('cab');
      same(contents(archive), files);
    }
  });

  it('a cabinet of a set opens every file that it holds completely', () => {
    for (const kind of ['none', 'mszip'] as const) {
      const archive = open(samples.cabinet(files, kind, { continued: true }));
      const last = archive.members.length - 1;
      expect(archive.row(last)).toMatchObject({ name: 'goes on', closed: 'It continues in another cabinet of the same set.' });
      for (const [name, data] of Object.entries(files)) expect(whole(archive.content(archive.resolve(name)).unpack()), name).toEqual(data);
    }
  });

  const systems: [string, string | undefined, 1 | 2 | 4 | 5 | 6, (data: Uint8Array) => Uint8Array][] = [
    ['gzip', undefined, 1, deflated], ['lz4', undefined, 5, (data) => samples.lz4Block(data)], ['xz', 'xz', 4, pack('xz', '--check=crc32')],
    ['lzma', 'xz', 2, pack('xz', '--format=lzma')], ['zstd', 'zstd', 6, pack('zstd', '-q')],
  ];
  for (const [name, tool, id, packer] of systems) {
    it('squashfs with ' + name, ({ skip }) => {
      needs(skip, ...tool ? [tool] : []);
      const archive = open(samples.squashfs(files, id, packer, { blockSize: 1 << 14, links }));
      expect(archive.format.id).toBe('squashfs');
      same(contents(archive), files);
      expect(archive.row(archive.members.findIndex(({ kind }) => kind === 'link')).link).toBe('../one');
    });
  }

  it('squashfs with empty folders and a file that is mostly a hole', () => {
    const all = { 'bin/program': program.slice(0, 5000), 'usr/one': files.one, 'usr/hole': new Uint8Array(64 << 20) };
    const archive = open(samples.squashfs(all, 1, deflated, { empty: ['mnt/', 'sys/', 'tmp/', 'usr/lib/', 'usr/src/'] }));
    same(contents(archive), all);
    expect(archive.notes).toEqual([]);
  });

  it('rpm with folders and files of several names, when only the header has the sizes', () => {
    const one = files.one.slice();
    const all: samples.Files = { 'bin/first': one, 'bin/other': program.slice(0, 5000), 'bin/second': one, 'etc/last': files.one };
    const archive = open(samples.rpm({ 'bin/': new Uint8Array(4096), ...all }, new Uint8Array(0), { bare: true }));
    same(contents(archive), all);
    expect(archive.members.map(({ name }) => name)).toEqual(Object.keys(all));
    expect(archive.notes).toEqual([]);
  });

  it('rpm, also when its names stand only in the header', ({ skip }) => {
    needs(skip, 'cpio');
    shell('find . -type f | cpio -o -H newc > $OUT/payload.cpio 2>/dev/null');
    const payload = made('payload.cpio');
    for (const bare of [false, true]) same(contents(open(samples.rpm(files, payload, { bare }))), files);
    const wrong = samples.rpm({ ...files, one: Uint8Array.of(121) }, payload);
    const archive = open(wrong);
    expect(() => whole(archive.content(archive.resolve('one')).unpack())).toThrow(/checksum/);
  });

  it('lz4 in all its forms, and lzw', () => {
    const all = Buffer.from(program);
    for (const options of [{}, { linked: false, sums: false, size: false }, { legacy: true }]) {
      expect(Buffer.compare(Buffer.from(contents(open(samples.lz4Frame(program, options), 'a.lz4')).a), all)).toBe(0);
    }
    const noise = Buffer.concat([Buffer.from('02214c1882808000f0', 'hex'), Buffer.alloc(32896, 255), Buffer.of(113), Buffer.alloc(1 << 23, 7)]);
    expect(contents(open(noise, 'a.lz4')).a).toHaveLength(1 << 23);
    for (const longest of [10, 12, 16]) expect(Buffer.compare(Buffer.from(contents(open(samples.lzw(program, longest), 'a.Z')).a), all)).toBe(0);
  });

  it('images for starting a computer', () => {
    const gz = new Uint8Array(zlib.gzipSync(program));
    const kernel = open(samples.uimage(gz, { packer: 1 }));
    expect([kernel.format.id, kernel.trail]).toEqual(['gzip', ['Linux-6.1']]);
    same(contents(kernel), { 'Linux-6.1': program });
    expect(kernel.placement(0)).toEqual({ arch: 'arm', bits: 32, bigEndian: false, base: 0x80008000, entry: 0x80008040 });
    same(contents(open(samples.uimage([program, files.one, files['data/noise']]))), { 'Linux-6.1 1': program, 'Linux-6.1 2': files.one, 'Linux-6.1 3': files['data/noise'] });
    for (const version of [0, 1, 2, 3, 4]) {
      const image = samples.androidBoot(version, { kernel: program, ramdisk: files['data/noise'], dtb: files.one });
      same(contents(open(image)), { kernel: program, ramdisk: files['data/noise'], ...(version === 2 && { dtb: files.one }) });
    }
    same(contents(open(samples.vendorBoot({ ramdisk: program, dtb: files.one }))), { vendor_ramdisk: program, dtb: files.one });
  });

  it('a sparse disk image reads like the whole one', () => {
    const data = new Uint8Array(300_000);
    data.set(program, 100_000);
    data.fill(0x55, 200_000, 260_000);
    const image = contents(open(samples.sparseImage(data), 'system.simg'))['system.img'];
    expect(Buffer.compare(Buffer.from(image.subarray(0, data.length)), Buffer.from(data))).toBe(0);
  });

  it('firmware that says where it belongs keeps its gaps', () => {
    const loads = [{ address: 0x20000000, data: files['data/noise'] }, { address: 0x08000000, data: program }];
    const place = { base: 0x08000000, regions: [{ offset: 0, address: 0x08000000, size: program.length }, { offset: program.length, address: 0x20000000, size: 5000 }] };
    const both = new Uint8Array(Buffer.concat([program, files['data/noise']]));
    for (const [name, data] of [['board.uf2', samples.uf2(loads)], ['board.dfu', samples.dfuse([{ name: '', parts: loads }])]] as const) {
      const archive = open(data, name);
      same(contents(archive), { 'board.bin': both });
      expect(archive.placement(0)).toMatchObject(place);
    }
    same(contents(open(samples.dfu(program), 'board.dfu')), { 'board.bin': program });
  });
});

describe('names, loops and bombs', () => {
  const tar = (entries: [name: string, data: Uint8Array, type?: string, link?: string][]) => {
    const parts = entries.map(([name, data, type = '0', link = '']) => {
      const header = new Uint8Array(512);
      header.set(bytesOf(name).subarray(0, 100));
      header.set(bytesOf('0000644\0' + '0000000\0' + '0000000\0' + data.length.toString(8).padStart(11, '0') + '\0' + '00000000000\0' + '        ' + type + link), 100);
      header.set(bytesOf('ustar\0' + '00'), 257);
      header.set(bytesOf(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 '), 148);
      return Buffer.concat([header, data, new Uint8Array(-data.length & 511)]);
    });
    return new Uint8Array(Buffer.concat([...parts, new Uint8Array(1024)]));
  };

  it('strange names are shown safely and still open', () => {
    const archive = open(tar([['../../etc/passwd', files.one], ['/absolute', files.one], ['a\u202egpj.exe', files.one], ['line\nbreak\x1b[2J', files.one]]));
    expect(archive.members.map((_, i) => archive.row(i).name)).toEqual(['../../etc/passwd', '/absolute', 'a\ufffdgpj.exe', 'line\ufffdbreak\ufffd[2J']);
    for (const { name } of archive.members) expect(archive.content(archive.resolve(name)).size).toBe(1);
    expect(archive.resolve('a\ufffdgpj.exe')).toBe(2);
  });

  it.each([0, 6] as const)('a changed byte in a zip file is found by its checksum, level %s', (level) => {
    const data = zipSync({ a: [program.slice(0, 9000), { level }] });
    const read = () => {
      const archive = Archive.open(sourceOf(data), 'changed.zip')!;
      finish(archive.list());
      return whole(archive.content(0).unpack());
    };
    expect(read()).toEqual(program.slice(0, 9000));
    data[31 + (level ? 4000 : 100)] ^= 1;
    expect(read).toThrow('damaged');
  });

  it('a comment that looks like the end of a zip file does not hide its files', () => {
    const end = (count: number, length: number, at: number, comment: Uint8Array) => {
      const bytes = Buffer.alloc(22);
      bytes.writeUInt32LE(0x06054b50, 0);
      bytes.writeUInt16LE(count, 8);
      bytes.writeUInt16LE(count, 10);
      bytes.writeUInt32LE(length, 12);
      bytes.writeUInt32LE(at, 16);
      bytes.writeUInt16LE(comment.length, 20);
      return Buffer.concat([bytes, comment]);
    };
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(1, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(1, 28);
    const files = Buffer.concat([head, bytesOf('a'), entry, bytesOf('a')]);
    const none = end(0, 0, 0, Buffer.alloc(0));
    const archive = Archive.open(sourceOf(Buffer.concat([files, end(1, 47, 31, none)])), 'comment.zip')!;
    finish(archive.list());
    expect(archive.members.map(({ name }) => name)).toEqual(['a']);
    const empty = Archive.open(sourceOf(none), 'empty.zip')!;
    finish(empty.list());
    expect(empty.members).toEqual([]);
  });

  it('links in a circle and links to nothing end with a message', () => {
    const none = new Uint8Array(0);
    const archive = open(tar([['a', none, '2', 'b'], ['b', none, '2', 'a'], ['c', none, '2', '/dev/null'], ['d', none, '1', 'e'], ['e', files.one]]));
    expect(() => archive.resolve('a')).toThrow(/link to/);
    expect(() => archive.resolve('c')).toThrow(/not in this file/);
    expect(archive.members[archive.resolve('d')].name).toBe('e');
  });

  it('files in files end at a depth of eight', () => {
    let data = tar([['inner', files.one]]);
    for (let i = 0; i < 9; i++) data = tar([['inner', data]]);
    expect(() => open(data, 'outer', new Array(7).fill('inner'))).not.toThrow();
    expect(() => open(data, 'outer', new Array(8).fill('inner'))).toThrow(/8 levels/);
  });

  it('a file that grows beyond every limit is stopped while it is unpacked', () => {
    const bomb = new Uint8Array(zlib.gzipSync(new Uint8Array(50_000_000)));
    const archive = open(bomb, 'bomb.gz');
    expect(() => whole(archive.content(0).unpack(), 1 << 20)).toThrow(/larger than 1 MiB/);
  });

  it('a list ends before its names fill the memory', () => {
    const long = 2 ** 20 - 100;
    const record = Buffer.concat([Buffer.from(`${long + 14} path=`), Buffer.alloc(long, 'a'), Buffer.from('\n')]);
    const once = Buffer.from(tar([['p', new Uint8Array(record), 'x'], ['short', files.one]]).slice(0, -1024));
    const archive = open({ size: once.length * 130, read: (at, target) => {
      for (let done = 0; done < target.length;) done += once.copy(target, done, (at + done) % once.length);
    } });
    expect(archive.members.map(({ name }) => name.length)).toEqual(new Array(128).fill(long));
    expect(archive.notes).toEqual(['Only the first 128 files are listed.']);
  });

  it('programs come first, and a filter finds parts of names', () => {
    const archive = open(tar([['doc/readme', bytesOf('text')], ['bin/tool', program], ['doc/tool.txt', bytesOf('text')]]));
    expect(archive.find({ programs: true })).toEqual([]);
    finish(archive.identify());
    expect(archive.find()).toEqual([1, 0, 2]);
    expect(archive.find({ filter: 'TOOL doc' })).toEqual([2]);
    expect(archive.find({ programs: true })).toEqual([1]);
    expect(archive.row(1).kind?.name).toMatch(/^(ELF|Mach-O|PE)/);
  });
});

describe('bytes that nothing here opens', () => {
  it('known files in them are found with their places and sizes', () => {
    const known: samples.Files = {
      'ELF x86-64': samples.elf(3000), Gzip: new Uint8Array(zlib.gzipSync(program)), 'U-Boot image': samples.uimage(program), LZ4: samples.lz4Frame(program),
      Cabinet: samples.cabinet(files, 'mszip'), 'LZ4 ': samples.lz4Frame(program, { legacy: true }),
    };
    const parts: Uint8Array[] = [];
    const wanted: { name: string; at: number; size: number }[] = [];
    let end = 0;
    const add = (data: Uint8Array) => {
      parts.push(data);
      end += data.length;
    };
    for (const [name, data] of Object.entries(known)) {
      add(noise(700 + random(3000)));
      wanted.push({ name: `0x${end.toString(16).padStart(8, '0')} ${name.trim()}`, at: end, size: data.length });
      add(data);
    }
    add(noise(999));
    const archive = Archive.search(slowSource(new Uint8Array(Buffer.concat(parts))), 'flash.bin');
    finish(archive.list());
    expect(archive.members).toEqual(wanted);
    same(contents(archive), Object.fromEntries(wanted.map(({ name }, i) => [name, Object.values(known)[i]])));
    const inner = finish(finish(archive.enter(1))!.unwrapped());
    finish(inner.list());
    same({ program: whole(inner.content(0).unpack()) }, { program });
  });

  it('they are described by their beginning and by how much a byte tells', () => {
    const look = (...parts: Uint8Array[]) => lookAt(sourceOf(new Uint8Array(Buffer.concat(parts))));
    expect(look(noise(20000))).toEqual({ kind: undefined, entropy: expect.closeTo(8, 0), order: 'packed' });
    expect(look(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), noise(20000))).toMatchObject({ kind: 'PNG image', order: 'packed' });
    expect(look(new Uint8Array(9000))).toMatchObject({ entropy: 0, order: 'empty' });
    expect(look(new Uint8Array(200_000).fill(255), noise(65536).map((byte) => byte & 63), new Uint8Array(200_000))).toMatchObject({ entropy: 6, order: 'mixed' });
    expect(look(files.one)).toMatchObject({ kind: 'Text', order: 'empty' });
  });
});

describe('damaged files', () => {
  const number = (value: number) => [0xf0, value & 255, value >> 8 & 255, value >> 16 & 255, value >>> 24];
  function sevenZip(directory: number[], packed = new Uint8Array(5)) {
    const head = new Uint8Array(32);
    const view = new DataView(head.buffer);
    head.set([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]);
    view.setUint32(12, packed.length, true);
    view.setUint32(20, directory.length, true);
    view.setUint32(28, crc32(Uint8Array.from(directory)), true);
    view.setUint32(8, crc32(head.subarray(12)), true);
    return new Uint8Array(Buffer.concat([head, packed, Uint8Array.from(directory)]));
  }
  const folder = (packed: number, size: number) => [6, 0, 1, 9, ...number(packed), 0, 7, 11, 1, 0, 1, 1, 0, 12, ...number(size), 0];

  it('a 7z file has a size for each of its parts', () => {
    const parts = (count: number, sizes: number[], names: string) =>
      sevenZip([1, 4, ...folder(5, 5), 8, 13, ...number(count), ...sizes, 0, 0, 5, names.length / 2, 17, names.length * 2 + 1, 0, ...[...names].flatMap((letter) => [letter.charCodeAt(0), 0]), 0, 0]);
    expect(open(parts(2, [9, 2], 'a\0b\0')).members.map(({ name, size }) => [name, size])).toEqual([['a', 2], ['b', 3]]);
    expect(open(parts(1, [], 'a\0')).members).toMatchObject([{ name: 'a', size: 5 }]);
    for (const [count, sizes] of [[2, []], [1 << 26, []], [1 << 26, [9, 2]]] as const) {
      expect(() => open(parts(count, [...sizes], 'a\0b\0')), String(count)).toThrow('The directory of this 7z file is damaged.');
    }
  });

  it('one damaged file does not hide the others of a squashfs', () => {
    const disk = samples.squashfs({ a: files.one, b: files.one }, 1, (data) => data);
    // a claims to be large, with no block list.
    const at = Buffer.from(disk).indexOf(Buffer.from([2, 0, 0o644 & 255, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]));
    new DataView(disk.buffer, disk.byteOffset).setUint32(at + 28, 0xffffffff, true);
    const archive = open(disk);
    expect(archive.notes).toEqual([]);
    expect(archive.members.map(({ name, size }) => [name, size])).toEqual([['a', 0xffffffff], ['b', 1]]);
    expect(() => whole(archive.content(0).unpack(), 2 ** 33)).toThrow(ToolError);
    expect(text(whole(archive.content(1).unpack()))).toBe('x');
  });

  it('a 7z file with a list that grows without end is refused before it is unpacked', () => {
    expect(() => open(sevenZip([23, ...folder(5, 2 ** 28 + 1), 0]))).toThrow('It takes more than 256 MiB.');
    expect(() => open(sevenZip([23, ...folder(5, 2 ** 28), 0]))).toThrow('It ends in the middle.');
  });

  const small: samples.Files = { 'bin/program': program.slice(0, 9000), one: files.one, noise: files['data/noise'].slice(0, 700) };
  const everything = (data: Uint8Array) => {
    const top = Archive.open(sourceOf(data), 'sample');
    if (!top) return undefined;
    const archive = finish(top.unwrapped());
    finish(archive.list());
    finish(archive.identify());
    return archive.members.map((member, i) => {
      archive.row(i);
      if (member.kind || member.closed) return 'closed';
      try {
        const bytes = whole(archive.content(i).unpack(), 1 << 26);
        return bytes.length + ':' + crc32(bytes);
      } catch (error) {
        if (!(error instanceof ToolError)) throw error;
        return 'error';
      }
    });
  };
  const gz = new Uint8Array(zlib.gzipSync(program.slice(0, 9000)));
  const loads = [{ address: 0x8000, data: small['bin/program'] }, { address: 0x20000, data: small.noise }];
  // formats with full checksums never give wrong bytes.
  const list: [string, Uint8Array, checked?: boolean][] = [
    ['gzip', gz, true], ['zlib', deflated(program.slice(0, 9000)), true], ['lz4', samples.lz4Frame(program.slice(0, 9000)), true], ['lz4 of old', samples.lz4Frame(program.slice(0, 9000), { legacy: true })],
    ['lzw', samples.lzw(program.slice(0, 9000))], ['disc', samples.disc(small, { links: { l: 'one' } })], ['cabinet', samples.cabinet(small, 'none')], ['mszip', samples.cabinet(small, 'mszip')],
    ['lzx', samples.cabinet(small, 'lzx')], ['squashfs', samples.squashfs(small, 1, deflated, { blockSize: 4096, links: { l: 'one' } })], ['uimage', samples.uimage(gz, { packer: 1 }), true],
    ['several uimages', samples.uimage([small.noise, small.one])], ['android boot', samples.androidBoot(2, { kernel: small['bin/program'], ramdisk: small.noise })],
    ['sparse', samples.sparseImage(small['bin/program'])], ['uf2', samples.uf2(loads)], ['dfu', samples.dfu(small.noise)], ['dfuse', samples.dfuse([{ name: 'a', parts: loads }])],
  ];
  const rounds = Number(process.env.CONTAINER_ROUNDS ?? 60);
  it.each(list)('%s', (_, data, checked) => {
    const right = everything(data)!;
    expect(right.length).toBeGreaterThan(0);
    const judge = (bytes: Uint8Array) => {
      let found: string[] | undefined;
      try {
        found = everything(bytes);
      } catch (error) {
        if (error instanceof ToolError) return;
        throw error;
      }
      if (checked) for (const row of found ?? []) expect(row === 'error' || right.includes(row)).toBe(true);
    };
    for (let i = 0; i < 64; i++) judge(data.slice(0, Math.floor(data.length * i / 64)));
    for (let i = 0; i < rounds; i++) {
      const copy = data.slice();
      copy[random(random(4) ? data.length : Math.min(data.length, 1024))] ^= 1 + random(255);
      judge(copy);
    }
  });
});
