import { expect, it } from 'vitest';
import { fileMembers } from '../fileMembers';

function record(name: string, body: string) {
  const size = new TextEncoder().encode(body).length;
  return name.padEnd(48) + String(size).padEnd(10) + '`\n' + body + (size % 2 ? '\n' : '');
}

it('resolves GNU byte offsets, BSD embedded names and odd padding', async () => {
  const file = new Blob(['!<arch>\n', record('/', 'index'), record('//', 'α/\nsecond/\n'),
    record('/4', 'xyz'), record('#1/4', 'test1234'), record('last/', '5')]);
  const rows = await fileMembers(file);
  expect(rows.map(row => row.name)).toEqual(['second', 'test', 'last']);
  expect(await Promise.all(rows.map(row => file.slice(row.offset, row.offset + row.length).text()))).toEqual(['xyz','1234','5']);
  await expect(fileMembers(file.slice(0, file.size - 2))).rejects.toThrow('truncated');
  await expect(fileMembers(new Blob(['!<arch>\n',record('/1', 'x')]))).rejects.toThrow('truncated');
});

it('checks wide Mach-O offsets in both byte orders before reading a slice', async () => {
  for (const little of [true,false]) {
    const data = new ArrayBuffer(72);
    const view = new DataView(data);
    view.setUint32(0,0xcafebabf,little);
    view.setUint32(4,1,little);
    view.setUint32(8,0x100000c,little);
    view.setBigUint64(16,40n,little);
    view.setBigUint64(24,32n,little);
    view.setUint32(40,0xfeedfacf,true);
    view.setUint32(44,0x100000c,true);
    expect(await fileMembers(new Blob([data]))).toEqual([{name:'ARM64', offset:40, length:32}]);
    view.setBigUint64(16,0xfffffffffffffffen,little);
    await expect(fileMembers(new Blob([data]))).rejects.toThrow('truncated');
  }
});

const encode = (text: string) => new TextEncoder().encode(text);
// the name field is 16 bytes wide, whatever the text in it.
function entry(name: string, body: string) {
  const header = new Uint8Array(60).fill(32);
  header.set(encode(name));
  header.set(encode(String(encode(body).length)), 48);
  header.set(encode('`\n'), 58);
  return new Blob([header, body, encode(body).length % 2 ? '\n' : '']);
}
const archive = (...parts: BlobPart[]) => new Blob(['!<arch>\n', ...parts]);
const listed = async (file: Blob) => Promise.all((await fileMembers(file)).map(async row =>
  [row.name, await file.slice(row.offset, row.offset + row.length).text()]));

it('lists short names outside of ASCII and Microsoft libraries', async () => {
  expect(await listed(archive(entry('\u00e9.o/', 'one'), entry('\u6771\u4eac.o/', 'four')))).toEqual([['\u00e9.o', 'one'], ['\u6771\u4eac.o', 'four']]);
  const names = 'release\\first member.obj\0second member.obj\0';
  const library = archive(entry('/', 'index'), entry('/', 'second index'), entry('/<ECSYMBOLS>/', 'ec'), entry('//', names),
    entry('/0', 'one'), entry('/25', 'four'), entry('short.obj/', '5'));
  expect(await listed(library)).toEqual([['release_first member.obj', 'one'], ['second member.obj', 'four'], ['short.obj', '5']]);
  await expect(fileMembers(archive(entry('//', names), entry('/3', 'x')))).rejects.toThrow('truncated');
});

it('ignores blank bytes behind the last member and nothing else', async () => {
  for (const tail of ['\n', '\0\0\0', ' \r\n']) expect(await listed(archive(entry('a.o/', 'four'), tail))).toEqual([['a.o', 'four']]);
  for (const tail of ['b.o/', '\n'.repeat(60), entry('b.o/', 'four').slice(0, 59)]) {
    await expect(fileMembers(archive(entry('a.o/', 'four'), tail))).rejects.toThrow('truncated');
  }
});

// a universal file with the given slices, each with its cpu type and subtype.
async function universal(...slices: Array<[number, number, Blob]>) {
  const directory = new DataView(new ArrayBuffer(8 + slices.length * 20));
  directory.setUint32(0, 0xcafebabe);
  directory.setUint32(4, slices.length);
  let offset = directory.byteLength;
  slices.forEach(([type, subtype, { size }], i) => {
    [type, subtype, offset, size, 0].forEach((value, field) => directory.setUint32(8 + i * 20 + field * 4, value));
    offset += size;
  });
  return new Blob([directory, ...slices.map(slice => slice[2])]);
}
function macho(type: number, subtype: number) {
  const view = new DataView(new ArrayBuffer(32));
  [0xfeedfacf, type, subtype].forEach((value, i) => view.setUint32(i * 4, value, true));
  return new Blob([view]);
}

it('names the slices of a universal file and lists the members of its archives', async () => {
  const arm = 0x100000c;
  const images = await fileMembers(await universal([arm, 0, macho(arm, 0)], [arm, 0x80000002, macho(arm, 0x80000002)],
    [0x1000007, 3, macho(0x1000007, 3)], [0x1000007, 8, macho(0x1000007, 8)]));
  expect(images.map(row => row.name)).toEqual(['ARM64', 'ARM64e', 'x86-64', 'x86-64h']);

  const library = (name: string) => archive(entry('__.SYMDEF', 'index'), entry('#1/8', name + '\0\0' + name.toUpperCase()));
  const file = await universal([0x1000007, 3, library('intel.')], [arm, 0, library('apple.')]);
  expect(await listed(file)).toEqual([['x86-64 \u00b7 intel.', 'INTEL.'], ['ARM64 \u00b7 apple.', 'APPLE.']]);
  await expect(fileMembers(file.slice(0, file.size - 2))).rejects.toThrow('truncated');
  await expect(fileMembers(await universal([arm, 0, new Blob(['neither a program nor a library'])]))).rejects.toThrow('truncated');

  const many = archive(...Array.from({ length: 2100 }, () => entry('a.o/', 'four')));
  expect(await fileMembers(await universal([arm, 0, many]))).toHaveLength(2100);
  await expect(fileMembers(await universal([arm, 0, many], [arm, 2, many]))).rejects.toThrow('4096 entries');
});
