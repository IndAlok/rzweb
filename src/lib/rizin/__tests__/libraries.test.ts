import { expect, it } from 'vitest';
import { Archive } from '../../../../mcp/src/containers/archive';
import { finish, whole } from '../../../../mcp/src/containers/container';
import { FileBytes } from '../../../../mcp/src/fileBytes';

const encode = (text: string) => new TextEncoder().encode(text);
const joined = (...parts: (string | Uint8Array)[]) => new Uint8Array(Buffer.concat(parts.map(part => typeof part === 'string' ? encode(part) : part)));

function open(data: Uint8Array) {
  const archive = Archive.open(FileBytes.of(data), 'library')!;
  finish(archive.list());
  return archive;
}
const listed = (data: Uint8Array) => {
  const archive = open(data);
  return archive.members.map((_, i) => [archive.row(i).name, new TextDecoder().decode(whole(archive.content(i).unpack()))]);
};
// what was read before the damage stays.
const damage = (data: Uint8Array) => {
  try {
    return open(data).notes.join(' ');
  } catch (error) {
    return (error as Error).message;
  }
};

// the name field is 16 bytes wide, whatever the text in it.
function entry(name: string, body: string | Uint8Array) {
  const header = new Uint8Array(60).fill(32);
  const data = joined(body);
  header.set(encode(name));
  header.set(encode(String(data.length)), 48);
  header.set(encode('`\n'), 58);
  return joined(header, data, data.length % 2 ? '\n' : '');
}
const archive = (...parts: (string | Uint8Array)[]) => joined('!<arch>\n', ...parts);

it('resolves GNU byte offsets, BSD embedded names and odd padding', () => {
  const file = archive(entry('/', 'index'), entry('//', '\u03b1/\nsecond/\n'), entry('/4', 'xyz'), entry('#1/4', 'test1234'), entry('last/', '5'));
  expect(listed(file)).toEqual([['second', 'xyz'], ['test', '1234'], ['last', '5']]);
  expect(damage(file.slice(0, -2))).toMatch(/cut off/);
  expect(damage(archive(entry('/1', 'x')))).toMatch(/directory of this archive is damaged/);
});

it('checks wide Mach-O offsets in both byte orders before reading a slice', () => {
  for (const little of [true, false]) {
    const data = new Uint8Array(72);
    const view = new DataView(data.buffer);
    view.setUint32(0, 0xcafebabf, little);
    view.setUint32(4, 1, little);
    view.setUint32(8, 0x100000c, little);
    view.setBigUint64(16, 40n, little);
    view.setBigUint64(24, 32n, little);
    view.setUint32(40, 0xfeedfacf, true);
    view.setUint32(44, 0x100000c, true);
    expect(open(data).members).toMatchObject([{ name: 'ARM64', offset: 40, size: 32 }]);
    view.setBigUint64(16, 0xfffffffffffffffen, little);
    expect(damage(data)).toMatch(/universal file is damaged/);
  }
});

it('lists short names outside of ASCII and Microsoft libraries', () => {
  expect(listed(archive(entry('\u00e9.o/', 'one'), entry('\u6771\u4eac.o/', 'four')))).toEqual([['\u00e9.o', 'one'], ['\u6771\u4eac.o', 'four']]);
  const names = 'release\\first member.obj\0second member.obj\0';
  const library = archive(entry('/', 'index'), entry('/', 'second index'), entry('/<ECSYMBOLS>/', 'ec'), entry('//', names),
    entry('/0', 'one'), entry('/25', 'four'), entry('short.obj/', '5'));
  expect(listed(library)).toEqual([['release\\first member.obj', 'one'], ['second member.obj', 'four'], ['short.obj', '5']]);
  expect(damage(archive(entry('//', names), entry('/3', 'x')))).toMatch(/damaged/);
});

it('ignores blank bytes behind the last member and nothing else', () => {
  for (const tail of ['\n', '\0\0\0', ' \r\n']) {
    expect(listed(archive(entry('a.o/', 'four'), tail))).toEqual([['a.o', 'four']]);
    expect(damage(archive(entry('a.o/', 'four'), tail))).toBe('');
  }
  for (const tail of ['b.o/', '\n'.repeat(60), entry('b.o/', 'four').slice(0, 59)]) expect(damage(archive(entry('a.o/', 'four'), tail))).toMatch(/damaged.*The list ends there/);
});

// a universal file with the given slices, each with its cpu type and subtype.
function universal(...slices: [number, number, Uint8Array][]) {
  const directory = new DataView(new ArrayBuffer(8 + slices.length * 20));
  directory.setUint32(0, 0xcafebabe);
  directory.setUint32(4, slices.length);
  let offset = directory.byteLength;
  slices.forEach(([type, subtype, { length }], i) => {
    [type, subtype, offset, length, 0].forEach((value, field) => directory.setUint32(8 + i * 20 + field * 4, value));
    offset += length;
  });
  return joined(new Uint8Array(directory.buffer), ...slices.map(slice => slice[2]));
}
function macho(type: number, subtype: number) {
  const view = new DataView(new ArrayBuffer(32));
  [0xfeedfacf, type, subtype].forEach((value, i) => view.setUint32(i * 4, value, true));
  return new Uint8Array(view.buffer);
}

it('names the slices of a universal file and lists the members of its archives', () => {
  const arm = 0x100000c;
  const images = open(universal([arm, 0, macho(arm, 0)], [arm, 0x80000002, macho(arm, 0x80000002)],
    [0x1000007, 3, macho(0x1000007, 3)], [0x1000007, 8, macho(0x1000007, 8)]));
  expect(images.members.map(({ name }) => name)).toEqual(['ARM64', 'ARM64e', 'x86-64', 'x86-64h']);

  const library = (name: string) => archive(entry('__.SYMDEF', 'index'), entry('#1/8', name + '\0\0' + name.toUpperCase()));
  const file = universal([0x1000007, 3, library('intel.')], [arm, 0, library('apple.')]);
  expect(listed(file)).toEqual([['x86-64 \u00b7 intel.', 'INTEL.'], ['ARM64 \u00b7 apple.', 'APPLE.']]);
  expect(damage(file.slice(0, -2))).toMatch(/damaged/);
  expect(damage(universal([arm, 0, encode('neither a program nor a library')]))).toMatch(/damaged/);
});
