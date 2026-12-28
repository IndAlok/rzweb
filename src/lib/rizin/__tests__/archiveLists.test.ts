import zlib from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Archive } from '../../../../mcp/src/containers/archive';
import { finish, whole } from '../../../../mcp/src/containers/container';
import type { ByteSource } from '../../../../mcp/src/fileBytes';
import * as samples from './helpers/containerSamples';

const { numbers } = samples;
const text = (value: string) => new Uint8Array(Buffer.from(value, 'latin1'));
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));
const zeros = (size: number) => new Uint8Array(size);
const fill = (bytes: Uint8Array, step: number) => join(bytes, zeros(-bytes.length & step - 1));
const one = text('x');
const entry = (name: string, data = zeros(0), links = 1) => {
  const fields = [1, 0o100644, 0, 0, links, 0, data.length, 0, 0, 0, 0, name.length + 1, 0].map((value) => value.toString(16).padStart(8, '0'));
  return join(fill(text('070701' + fields.join('') + name + '\0'), 4), fill(data, 4));
};
const trailer = entry('TRAILER!!!');

type Parts = (Uint8Array | [times: number, bytes: Uint8Array])[];

function file(...parts: Parts) {
  const rows = parts.map((part) => part instanceof Uint8Array ? { times: 1, bytes: Buffer.from(part) } : { times: part[0], bytes: Buffer.from(part[1]) });
  const asked = { calls: 0, bytes: 0 };
  const source: ByteSource = {
    size: rows.reduce((sum, { times, bytes }) => sum + times * bytes.length, 0),
    read(at, target) {
      asked.calls++;
      asked.bytes += target.length;
      let [start, done] = [0, 0];
      for (const { times, bytes } of rows) {
        const end = start + times * bytes.length;
        while (done < target.length && at + done < end) done += bytes.copy(target, done, (at + done - start) % bytes.length);
        start = end;
      }
    },
  };
  return { source, asked };
}

function list({ source, asked }: ReturnType<typeof file>, archive = Archive.open(source, 'sample')!) {
  const work = archive.list();
  let [steps, longest] = [0, 0];
  for (let done: boolean | undefined; !done; steps++) {
    const before = asked.bytes;
    ({ done } = work.next());
    longest = Math.max(longest, asked.bytes - before);
  }
  return { archive, members: archive.members, names: archive.members.map(({ name }) => name), notes: archive.notes, steps, longest };
}
const contentOf = (archive: Archive, index: number) => Buffer.from(whole(archive.content(index).unpack(), 1 << 28)).toString('latin1');

function keeping<T>(work: () => T) {
  const set = vi.spyOn(Map.prototype, 'set');
  const result = work();
  const kept = set.mock.calls.slice();
  set.mockRestore();
  return { result, kept };
}
afterEach(() => vi.restoreAllMocks());

describe('tar', () => {
  const damaged = 'A header in this tar file is damaged.';
  function header(name: string, size = 0, type = '0', change: (bytes: Uint8Array) => void = () => {}) {
    const bytes = zeros(512);
    bytes.set(text(name));
    bytes.set(text('0000644\0' + '0000000\0' + '0000000\0' + size.toString(8).padStart(11, '0') + '\0' + '00000000000\0' + '        ' + type), 100);
    bytes.set(text('ustar\0' + '00'), 257);
    change(bytes);
    bytes.set(text(bytes.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 '), 148);
    return bytes;
  }
  // the length prefix counts itself.
  const record = (key: string, value: string) => {
    const rest = key.length + value.length + 3;
    return text(`${rest + String(rest + String(rest).length).length} ${key}=${value}\n`);
  };
  const said = (type: string, ...records: Uint8Array[]) => {
    const bytes = join(...records);
    return join(header('said', bytes.length, type), fill(bytes, 512));
  };
  const end = zeros(1024);

  it('keeps only what matters of the headers in front of a file', () => {
    const data = join(said('g', record('comment', 'of all'), record('path', 'every')), said('x', record('note', 'of one'), record('path', 'long name')), header('a'), header('b'), end);
    const { result, kept } = keeping(() => list(file(data)));
    expect(result.names).toEqual(['long name', 'every']);
    expect(new Set(kept.map(([key]) => key))).toEqual(new Set(['path']));
  });

  const ways: [string, (name: string) => Uint8Array][] = [
    ['name', (name) => said('x', record('path', name))], ['target', (name) => said('x', record('linkpath', name))],
    ['name the older way', (name) => said('L', text(name + '\0'))], ['target the older way', (name) => said('K', text(name + '\0'))],
  ];
  it.each(ways)('takes a %s up to a mebibyte', (what, said) => {
    const read = (size: number) => list(file(said('n'.repeat(size)), header('a', 0, '2'), end)).members[0];
    expect((what.startsWith('name') ? read(2 ** 20).name : read(2 ** 20).link!).length).toBe(2 ** 20);
    expect(() => read(2 ** 20 + 1)).toThrow(damaged);
  });

  const attribute = (size: number): Parts => {
    const head = text(`${size} note=`);
    const rest = size - head.length - 1;
    return [header('said', size, 'x'), head, [Math.floor(rest / 4096), text('a'.repeat(4096))], text('a'.repeat(rest % 4096) + '\n'), zeros(-size & 511)];
  };
  it('reads up to 32 mib in front of a file, one header after the other', () => {
    const twice = list(file(...attribute(2 ** 24), ...attribute(2 ** 24), header('a'), ...attribute(2 ** 24), header('b'), end));
    expect(twice.names).toEqual(['a', 'b']);
    expect(twice.longest).toBeLessThan(2 ** 24 + 2048);
    expect(() => list(file(...attribute(2 ** 24), ...attribute(2 ** 24), ...attribute(100), header('a'), end))).toThrow(damaged);
    const short = said('x', record('note', 'a'));
    expect(list(file([64, short], header('a'), end)).steps).toBeGreaterThan(64);
    expect(() => list(file([65, short], header('a'), end))).toThrow(damaged);
  });

  it('takes no map of holes from a header for all files', () => {
    const { archive } = list(file(said('g', record('GNU.sparse.map', '0,2'), record('GNU.sparse.offset', '0'), record('GNU.sparse.numbytes', '1')), header('a', 5), fill(text('hello'), 512), end));
    expect(archive.members[0].size).toBe(5);
    expect(contentOf(archive, 0)).toBe('hello');
  });

  // sparse files in each tar notation, all pieces empty.
  const old = header('a', 0, 'S', (bytes) => {
    bytes.set(text('ustar  \0'), 257);
    bytes.set(text('\x0100000000000\0'), 482);
  });
  const block = text(('0'.repeat(11) + '\0').repeat(42) + '\x01' + '\0'.repeat(7));
  const lines = (pairs: number, bytes = 0) => join(said('x', record('GNU.sparse.major', '1'), record('GNU.sparse.realsize', '0')), header('a', bytes), text(String(pairs).padStart(19, '0') + '\n'));
  const line = (pairs: number) => join(said('x', record('GNU.sparse.map', '0,0,'.repeat(pairs - 1) + '0,0')), header('a'));

  it('refuses a map with more pieces than any file has', () => {
    expect(() => list(file(line(2 ** 20 + 1), end))).toThrow(damaged);
    expect(() => list(file(old, [Math.ceil(2 ** 20 / 21), block], zeros(512), end))).toThrow(damaged);
    const long = file(lines(2 ** 20 + 1, 2 ** 23), text('0\n'.repeat(246)), [2 ** 14, text('0\n'.repeat(256))], end);
    expect(() => list(long)).toThrow(damaged);
    expect(long.asked.bytes).toBeLessThan(2 ** 14);
  });

  it('ends when the maps of all files together are too long', () => {
    const { names, notes } = list(file([3, line(2 ** 20)], end));
    expect(names).toEqual(['a', 'a']);
    expect(notes).toEqual([damaged + ' The list ends there.']);
  });

  it('gives control back while it reads a map', () => {
    const blocks = list(file(old, [1000, block], zeros(512), end));
    expect([blocks.names, blocks.notes]).toEqual([['a'], []]);
    expect(blocks.longest).toBeLessThan(2048);
    const rows = list(file(lines(128 * 501 + 123, 512 * 502), text('0\n'.repeat(246)), [501, text('0\n'.repeat(256))], end));
    expect([rows.names, rows.notes]).toEqual([['a'], []]);
    expect(rows.longest).toBeLessThan(2048);
  });

  it('counts where links lead like names', () => {
    const target = 2 ** 20 - 100;
    const { names, notes } = list(file([130, join(said('K', text('t'.repeat(target) + '\0')), header('a', 0, '2'))], end));
    expect(names).toHaveLength(128);
    expect(notes).toEqual(['Only the first 128 files are listed.']);
  });

  it('counts names and where links lead together, and letters that take two bytes twice', () => {
    const size = 2 ** 20 - 100;
    const listed = (...said: Uint8Array[]) => list(file([130, join(...said, header('a', 0, '2'))], end)).names.length;
    expect(listed(said('L', text('n'.repeat(size) + '\0')), said('K', text('t'.repeat(size) + '\0')))).toBe(64);
    expect(listed(said('K', new Uint8Array(Buffer.from('ā'.repeat(size / 2) + '\0'))))).toBe(128);
  });

  it('is read only once when it breaks off inside of another file', () => {
    const cut = file(zeros(64), [400, header('a')], text('damaged '.repeat(64)));
    expect(list(cut, Archive.search(cut.source, 'flash')).names).toEqual([]);
    expect(cut.asked.calls).toBeLessThan(400 * 20);
  });
});

describe('disc image', () => {
  const damaged = 'A folder of this disc image is damaged.';
  const both = (value: number) => numbers([4, value], [-4, value]);
  const field = (kind: string, ...bytes: Uint8Array[]) => join(text(kind), Uint8Array.of(join(...bytes).length + 4, 1), ...bytes);
  const row = (at: number, size: number, flags: number, name: string, ...more: Uint8Array[]) => {
    const bytes = fill(join(zeros(2), both(at), both(size), zeros(7), Uint8Array.of(flags, 0, 0, 1, 0, 0, 1, name.length), text(name), zeros(1 - name.length % 2), ...more), 2);
    bytes[0] = bytes.length;
    return bytes;
  };
  const goesOn = (sector: number, size: number) => field('CE', both(sector), both(0), both(size));
  const named = (name: string) => field('NM', Uint8Array.of(1), text(name));
  // the first folder is in sector 18, areas follow.
  const described = (count: number, rows: Uint8Array, ...areas: Uint8Array[]) => {
    const describe = (type: number) => fill(join(Uint8Array.of(type), text('CD001'), zeros(150), row(16 + count, 2048, 2, '\0')), 2048);
    return file(zeros(32768), describe(1), [count - 2, describe(3)], describe(255), fill(join(row(16 + count, 2048, 2, '\0', field('SP', Uint8Array.of(0xbe, 0xef, 0))), rows), 2048), ...areas.map((area) => fill(area, 2048)));
  };
  const disc = (fields: Uint8Array, ...areas: Uint8Array[]) => described(2, row(18, 1, 0, 'A', fields), ...areas);

  it('follows what goes on somewhere else only once', () => {
    const { names, notes } = list(disc(join(named('a'), goesOn(19, 34)), join(named('b'), goesOn(19, 34))));
    expect([names, notes]).toEqual([['ab'], []]);
  });

  const long: [string, (size: number) => Uint8Array][] = [
    ['name', (size) => join(...Array.from({ length: Math.ceil(size / 200) }, (_, i) => named('n'.repeat(Math.min(200, size - i * 200)))))],
    ['target', (size) => join(...Array.from({ length: Math.ceil(size / 200) }, (_, i) => {
      const part = Math.min(200, size - i * 200);
      return field('SL', Uint8Array.of(0, i * 200 + part < size ? 1 : 0, part), text('n'.repeat(part)));
    }))],
  ];
  it.each(long)('takes a %s of up to 4096 letters', (what, fields) => {
    const read = (size: number) => list(disc(goesOn(19, fields(size).length), fields(size))).members[0];
    expect((what === 'name' ? read(4096).name : read(4096).link!).length).toBe(4096);
    expect(() => read(4097)).toThrow(damaged);
  });

  it('reads up to 64 kib about one file', () => {
    const areas = Array.from({ length: 8 }, (_, i) => fill(join(named(`${i}`), goesOn(35 + 16 * i, 2 ** 15)), 2 ** 15));
    const sample = disc(goesOn(19, 2 ** 15), ...areas);
    expect(list(sample).names).toEqual(['01']);
    expect(sample.asked.bytes).toBeLessThan(2 ** 16 + 20 * 2048);
  });

  it('has up to 48 descriptions', () => {
    expect(list(described(48, row(64, 1, 0, 'A'))).names).toEqual(['A']);
    const more = described(1000, row(1016, 1, 0, 'A'));
    expect(() => list(more)).toThrow('The description of this disc image is damaged.');
    expect(more.asked.bytes).toBeLessThan(60 * 2048);
  });

  it('ends when the paths of its folders are too long together', () => {
    const name = long[0][1](4096);
    const folder = (i: number) => row(22 + i, 2048, 2, 'F', goesOn(19, name.length));
    const nested = (count: number) => list(described(2, join(row(18, 1, 0, 'A'), folder(0)), name, ...Array.from({ length: count }, (_, i) => i < count - 1 ? folder(i + 1) : zeros(1))));
    expect(nested(200)).toMatchObject({ names: ['A'], notes: [] });
    expect(nested(300)).toMatchObject({ names: ['A'], notes: [damaged + ' The list ends there.'] });
  });
});

describe('packages', () => {
  const damaged = 'The header of this package is damaged.';
  const header = (...tags: [tag: number, count: number, bytes: Uint8Array][]) => {
    let at = 0;
    const table = tags.map(([tag, count, { length }]) => numbers([-4, tag], [-4, 0], [-4, (at += length) - length], [-4, count]));
    return join(numbers([-4, 0x8eade801], [4, 0], [-4, tags.length], [-4, at]), ...table, ...tags.map(([, , bytes]) => bytes));
  };
  const rpm = (tags: Parameters<typeof header>, ...body: Uint8Array[]) => file(join(numbers([-4, 0xedabeedb]), zeros(92), header(), header(...tags), ...body));

  it('puts the names of its files together when they are listed', () => {
    const folder = 'n'.repeat(300);
    const files = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`${folder}/${i}`, text('file ' + i)]));
    const sample = file(samples.rpm(files, zeros(0), { bare: true }));
    const { result: { archive, names }, kept } = keeping(() => list(sample));
    expect(names).toEqual(Object.keys(files));
    expect(kept.filter(([key]) => String(key).length > 300)).toEqual([]);
    expect(contentOf(archive, 99)).toBe('file 99');
    const named = (data: string) => list(file(samples.rpm(files, join(entry(`./${folder}/7`, text(data)), trailer)))).archive;
    expect(contentOf(named('file 7'), 0)).toBe('file 7');
    expect(() => contentOf(named('file 8'), 0)).toThrow(/checksum/);
  });

  it('refuses a folder with an endless name and more files than any package has', () => {
    const inFolder = (size: number) => list(file(samples.rpm({ ['n'.repeat(size - 2) + '/a']: one }, zeros(0), { bare: true }))).names[0].length;
    expect(inFolder(4096)).toBe(4096);
    expect(() => inFolder(4097)).toThrow(damaged);
    expect(list(rpm([[1117, 2 ** 20, zeros(2 ** 20)]], trailer)).names).toEqual([]);
    expect(() => list(rpm([[1117, 2 ** 20 + 1, zeros(2 ** 20 + 1)]], trailer))).toThrow(damaged);
  });

  it('refuses a header of more than 64 mib', () => {
    const sized = (size: number) => file(numbers([-4, 0xedabeedb]), zeros(92), header(), numbers([-4, 0x8eade801], [4, 0], [-4, 0], [-4, size]), [2 ** 14, zeros(4096)], zeros(size - 2 ** 26), trailer);
    expect(list(sized(2 ** 26)).names).toEqual([]);
    const more = sized(2 ** 26 + 1);
    expect(() => list(more)).toThrow(damaged);
    expect(more.asked.bytes).toBeLessThan(2 ** 16);
  });

  it('gathers the names of one file in one list', () => {
    const word = (...values: number[]) => numbers(...values.map((value): [number, number] => [-4, value]));
    const short = numbers([-2, 0o100644], [-2, 0o100644]);
    const tags: Parameters<typeof header> = [[1117, 2, text('a\0b\0')], [1030, 2, short], [1095, 2, word(1, 1)], [1096, 2, word(5, 5)], [1028, 2, word(1, 1)], [1037, 2, word(0, 0)]];
    const numbered = (index: number, ...data: Uint8Array[]) => join(text('07070X' + index.toString(16).padStart(8, '0')), zeros(2), ...data);
    const { result: { members }, kept } = keeping(() => list(rpm(tags, ...new Array(200).fill(numbered(0)), numbered(1, fill(one, 4)), trailer)));
    expect(members.map(({ name, size }) => name + size)).toEqual([...new Array(200).fill('a1'), 'b1']);
    expect(new Set(kept.map(([, value]) => value).filter((value) => value?.[0]?.from)).size).toBe(1);
  });
});

describe('cpio', () => {
  it('passes the zeros behind its end in large pieces', () => {
    const sample = file(entry('a', one), trailer, [4096, zeros(1024)]);
    const { names, notes, steps } = list(sample);
    expect([names, notes]).toEqual([['a'], []]);
    expect(sample.asked.calls).toBeLessThan(60);
    expect(steps).toBeGreaterThan(16);
  });

  it.each([0, 1, 4, 7, 508, 511, 512, 513, 516, 1 << 18, (1 << 18) + 510, (1 << 18) + 512, (1 << 18) + 515])('finds what follows behind %i zeros', (gap) => {
    const first = join(entry('a', one), trailer);
    const { archive, names } = list(file(first, zeros(gap), entry('b', text('more')), trailer, zeros(40)));
    // entries are 4 byte aligned.
    if (gap % 4) expect(archive.members[1]).toMatchObject({ name: 'rest', at: first.length + gap - gap % 4 });
    else expect([names, contentOf(archive, 1)]).toEqual([['a', 'b'], 'more']);
  });

  it.each([0, 1000])('finds what follows the zeros of a packed file that breaks off behind that, %i bytes into another file', (before) => {
    const start = join(entry('a', one), trailer);
    const data = join(entry('first', zeros(before)), entry('start', join(start, zeros(2 ** 20 - 2 ** 16 - before - start.length), entry('b', one), trailer, zeros(2 ** 20))));
    const cut = new Uint8Array(zlib.gzipSync(data, { level: 0 })).subarray(0, 2 ** 20 + 2 ** 17);
    const outer = finish(Archive.open(file(cut).source, 'sample')!.unwrapped());
    while (outer.members.length < 2) outer.list().next();
    const { names, notes } = list(file(), finish(outer.enter(1))!);
    expect([names, notes]).toEqual([['a', 'b'], ['It ends in the middle. The file is cut off or damaged. The list ends there.']]);
  });

  const packers: [string, (data: Uint8Array) => Uint8Array][] = [
    ['gzip', (data) => new Uint8Array(zlib.gzipSync(data))], ['zstd', (data) => join(numbers([4, 0xfd2fb528], [2, 0x5800], [3, data.length * 8 + 1]), data)],
    ['lz4', (data) => samples.lz4Frame(data)], ['lz4 of old', (data) => samples.lz4Frame(data, { legacy: true })],
  ];
  it.each(packers)('goes on in what %s packs, and zeros can follow that', (_, pack) => {
    const [first, second, third] = ['a', 'b', 'c'].map((name) => join(entry(name, one), name === 'b' ? zeros(0) : trailer));
    const { names, notes } = list(file(first, pack(second), zeros(500), pack(third), zeros(500)));
    expect([names, notes]).toEqual([['a', 'b', 'c'], []]);
  });

  it('gathers the names of one file in one list', () => {
    const { result: { archive, members }, kept } = keeping(() => list(file([300, entry('a', zeros(0), 301)], entry('b', one, 301), trailer)));
    expect(members.every(({ size }) => size === 1)).toBe(true);
    expect(contentOf(archive, 0)).toBe('x');
    expect(new Set(kept.map(([, value]) => value)).size).toBe(1);
  });
});

describe('zip', () => {
  const linked = (blocks: number, count = 1, others: { packed: number; mode: number; at: number }[] = []) => {
    const target = text('../one');
    const packed: Parts = [[blocks, Uint8Array.of(0, 0, 0, 255, 255)], new Uint8Array(zlib.deflateRawSync(target))];
    const size = file(...packed).source.size;
    const common = (size: number) => numbers([2, 20], [2, 0], [2, 8], [4, 0], [4, zlib.crc32(target)], [4, size], [4, target.length], [2, 1], [2, 0]);
    const entry = (size: number, mode = 0o120777, at = 0) => join(numbers([4, 0x02014b50], [1, 20], [1, 3]), common(size), numbers([2, 0], [2, 0], [2, 0], [2, 0], [2, mode], [4, at]), text('l'));
    const [first, all] = [others.map(({ packed, mode, at }) => entry(packed, mode, at)), others.length + count];
    return file(numbers([4, 0x04034b50]), common(size), text('l'), ...packed, ...first, [count, entry(size)], numbers([4, 0x06054b50], [4, 0], [2, all], [2, all], [4, all * entry(0).length], [4, size + 31], [2, 0]));
  };
  it('shows where a link leads when that is packed in a few bytes', () => {
    expect(list(linked(3000)).archive.row(0)).toMatchObject({ name: 'l', link: '../one' });
    const { archive, longest } = list(linked(4000));
    expect(archive.row(0)).toMatchObject({ name: 'l', size: 6, link: undefined, closed: undefined });
    expect(longest).toBeLessThan(200);
    expect(contentOf(archive, 0)).toBe('../one');
    expect(list(linked(3000, 3)).members.map(({ link }) => link)).toEqual(['../one', undefined, undefined]);
  });

  it('shows where a link leads whatever stands in front of it', () => {
    const others = [{ packed: 2 ** 30, mode: 0o100644, at: 0 }, ...new Array(3).fill({ packed: 2 ** 14, mode: 0o120777, at: 40 })];
    expect(list(linked(3000, 1, others)).members.map(({ link }) => link)).toEqual([undefined, undefined, undefined, undefined, '../one']);
  });
});

describe('7z', () => {
  it('refuses a list of more than 256 mib before it is read', () => {
    const start = numbers([8, 0], [8, 2 ** 28 + 1], [4, 0]);
    const sample = file(text('7z\xbc\xaf\x27\x1c\0\x04'), numbers([4, zlib.crc32(start)]), start, [2 ** 16, zeros(4096)], one);
    expect(() => list(sample)).toThrow('Its list of files can\'t be read. It takes more than 256 MiB.');
    expect(sample.asked.bytes).toBeLessThan(2 ** 14);
  });
});

describe('images', () => {
  it('a dfu file has a limit for its parts, and they are read one by one', () => {
    const dfu = (count: number, ...elements: Parts) => file(text('DfuSe\x01'), numbers([4, 0], [1, 1]), text('Target\0'), zeros(259), numbers([4, 0], [4, count]), ...elements);
    const { members, steps } = list(dfu(641, [10, zeros(512)], numbers([4, 0x8000], [4, 1]), one));
    expect(members).toMatchObject([{ name: 'sample.bin', size: 1, parts: [[expect.any(Number), 1]] }]);
    expect(steps).toBeGreaterThan(640);
    expect(() => list(dfu(2 ** 20 + 1, [2 ** 14, zeros(512)], zeros(8)))).toThrow('The list of parts in this file is damaged.');
  });

  it('the checksum of a dfu file above 1 gib is left out', () => {
    const large = file([2 ** 18, zeros(4096)], samples.dfu(one));
    expect(list(large)).toMatchObject({ members: [{ name: 'sample.bin', size: 2 ** 30 + 1 }], notes: [] });
    expect(large.asked.bytes).toBeLessThan(2 ** 16);
  });

  it('a uf2 file has a limit for its blocks, and they are read in large pieces', () => {
    const block = (flags: number) => join(numbers([4, 0x0a324655], [4, 0x9e5d5157], [4, flags], [4, 0], [4, 0], [4, 0], [4, 1], [4, 0]), zeros(476), numbers([4, 0x0ab16f30]));
    const uf2 = (count: number) => file(block(1), [count, block(0)]);
    const { members, steps } = list(uf2(2 ** 14));
    expect(members).toMatchObject([{ name: 'sample.bin', size: 0 }]);
    expect(steps).toBeGreaterThan(2 ** 23 / 2 ** 18);
    const more = uf2(2 ** 20 + 1);
    expect(() => list(more)).toThrow('It has too many blocks. The file is damaged.');
    expect(more.asked.calls).toBeLessThan(2 ** 12);
  });

  const chunk = (kind: number, count: number, ...body: Uint8Array[]) => join(numbers([2, kind], [2, 0], [4, count], [4, 12 + join(...body).length]), ...body);
  const sparse = (block: number, blocks: number, chunks: number, ...parts: Parts) => file(numbers([4, 0xed26ff3a], [2, 1], [2, 0], [2, 28], [2, 12], [4, block], [4, blocks], [4, chunks], [4, 0]), ...parts);
  const [hole, filled] = [chunk(0xcac3, 1), chunk(0xcac2, 1, text('abcd'))].map((bytes) => join(...new Array<Uint8Array>(64).fill(bytes)));

  it('a sparse image has a limit for the parts that hold something, and they are read one by one', () => {
    const { archive, steps } = list(sparse(4, 2 ** 20 + 65, 2 ** 20 + 65, [2 ** 14 + 1, hole], chunk(0xcac1, 1, text('last'))));
    expect(steps).toBeGreaterThan(2 ** 20);
    const target = new Uint8Array(12);
    archive.content(0).stored!.read(2 ** 22 + 252, target);
    expect(Buffer.from(target).toString('latin1')).toBe('\0\0\0\0last\0\0\0\0');
    expect(() => list(sparse(4, 2 ** 20 + 64, 2 ** 20 + 64, [2 ** 14 + 1, filled]))).toThrow('The list of blocks in this image is damaged.');
  });

  it('a sparse image reads the same from every place', () => {
    const kinds = [chunk(0xcac3, 3), chunk(0xcac2, 2, text('abcd')), chunk(0xcac1, 2, text('0123456789abcdef')), chunk(0xcac2, 1, zeros(4)), chunk(0xcac1, 0), chunk(0xcac1, 1, text('ABCDEFGH')), chunk(0xcac4, 0, zeros(4)), chunk(0xcac3, 1)];
    const image = join(zeros(24), text('abcdabcdabcdabcd'), text('0123456789abcdef'), zeros(8), text('ABCDEFGH'), zeros(8));
    const { stored } = list(sparse(8, 10, kinds.length, ...kinds)).archive.content(0);
    expect(stored!.size).toBe(image.length);
    for (let at = 0; at < image.length; at++) {
      for (let size = 1; at + size <= image.length; size++) {
        const target = new Uint8Array(size).fill(255);
        stored!.read(at, target);
        expect(Buffer.compare(Buffer.from(target), Buffer.from(image.subarray(at, at + size))), `${size} at ${at}`).toBe(0);
      }
    }
  });
});

describe('files inside of others', () => {
  const archive = join(entry('inner', one), trailer);
  const search = (sample: ReturnType<typeof file>) => list(sample, Archive.search(sample.source, 'flash'));

  it('go through an archive that breaks off only once', () => {
    const cut = file(zeros(64), [400, entry('a')], text('damaged '.repeat(20)));
    expect(search(cut).names).toEqual([]);
    expect(cut.asked.calls).toBeLessThan(400 * 20);
    const start = 64 + 50 * entry('a').length + entry('holds', archive).length - archive.length;
    const parts = [zeros(64), join(...new Array(50).fill(entry('a'))), entry('holds', archive), join(...new Array(50).fill(entry('a'))), text('damaged '.repeat(20))];
    const behind = join(...parts).length;
    const { names } = search(file(...parts, archive, text('damaged '.repeat(20))));
    expect(names).toEqual([start, behind].map((at) => `0x${at.toString(16).padStart(8, '0')} Cpio`));
  });

  it.each(['/', 'debian-binary'])('go through a library of %s that breaks off only once', (name) => {
    const member = text(name.padEnd(16) + '0'.padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '644'.padEnd(8) + '8'.padEnd(10) + '`\n' + '!<arch>\n');
    const cut = file(zeros(64), text('!<arch>\n'), [400, member], text('damaged '.repeat(20)));
    expect(search(cut).names).toEqual([]);
    expect(cut.asked.calls).toBeLessThan(400 * 20);
  });

  it('do not read the same table for every program', () => {
    const elf = samples.elf(120).slice(0, 64);
    elf.set(numbers([8, 500 * 64]), 32);
    elf.set(numbers([2, 60000]), 56);
    const sample = file(zeros(64), [500, elf], [1000, zeros(4096)]);
    const { steps } = search(sample);
    expect(steps).toBeGreaterThan(500);
    expect(sample.asked.bytes).toBeLessThan(2 ** 25);
  });
});

describe('universal file', () => {
  it('lists a library once that several slices share', () => {
    const member = text('a/'.padEnd(16) + '0'.padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '644'.padEnd(8) + '2'.padEnd(10) + '`\n' + 'xy');
    const library = join(text('!<arch>\n'), ...new Array(50).fill(member));
    const at = 8 + 40 * 20;
    const sample = file(numbers([-4, 0xcafebabe], [-4, 40]), [40, numbers([-4, 7], [-4, 3], [-4, at], [-4, library.length], [-4, 0])], library);
    const { names, notes, steps } = list(sample);
    expect(names).toEqual(new Array(50).fill('x86 · a'));
    expect(notes).toEqual(['The directory of this universal file is damaged. The list ends there.']);
    expect(steps).toBeGreaterThan(80);
    expect(sample.asked.calls).toBeLessThan(400);
  });
});
