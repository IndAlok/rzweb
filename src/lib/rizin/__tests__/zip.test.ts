import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { crc32 } from '../../../../mcp/src/containers/checksums';
import { readZip, writeZip } from '../zip';

vi.mock('../../../../mcp/src/containers/checksums', async (load) => {
  const real = await load<{ crc32: typeof crc32 }>();
  return { ...real, crc32: vi.fn(real.crc32) };
});

const text = async (blob: Blob) => new TextDecoder().decode(await blob.arrayBuffer());
const entry = (name: string, content: string) => ({ name, data: new Blob([content]) });

it('writes files that other programs can read, and reads them back without copying', async () => {
  const seen: number[] = [];
  const zip = await writeZip([entry('0001-größe.bin', 'one'), entry('empty', ''), entry('projects.json', '[]')], { onProgress: (done) => seen.push(done) });
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  expect(Object.entries(files).map(([name, data]) => [name, strFromU8(data)])).toEqual([['0001-größe.bin', 'one'], ['empty', ''], ['projects.json', '[]']]);
  expect(seen.at(-1)).toBe(5);
  const read = await readZip(zip);
  expect(await Promise.all([...read].map(async ([name, open]) => [name, await text(await open())]))).toEqual([['0001-größe.bin', 'one'], ['empty', ''], ['projects.json', '[]']]);
});

it('knows the checksum of a file from its pieces', () => {
  const data = strToU8('123456789');
  expect(crc32(data)).toBe(0xcbf43926);
  expect(crc32(data.subarray(4), crc32(data.subarray(0, 4)))).toBe(0xcbf43926);
  const long = Uint8Array.from({ length: 100003 }, (_, i) => i * 7);
  expect(crc32(long.subarray(33), crc32(long.subarray(0, 33)))).toBe(crc32(long));
});

it('reads a file that was packed again with compression, up to the size that it names', async () => {
  const content = 'a'.repeat(100000);
  const zip = zipSync({ 'a.txt': strToU8(content), 'b.txt': [strToU8('stored'), { level: 0 }] }, { level: 9 });
  const read = await readZip(new Blob([zip as Uint8Array<ArrayBuffer>]));
  expect(await text(await read.get('a.txt')!())).toBe(content);
  expect(await text(await read.get('b.txt')!())).toBe('stored');
  // the directory says 100 bytes, the data unpacks to more.
  const view = new DataView(zip.buffer);
  const directory = zip.findIndex((_, i) => i + 4 < zip.length && view.getUint32(i, true) === 0x02014b50);
  view.setUint32(directory + 24, 100, true);
  const wrong = await readZip(new Blob([zip as Uint8Array<ArrayBuffer>]));
  await expect(wrong.get('a.txt')!()).rejects.toThrow('This ZIP is damaged.');
});

it('refuses what is no zip, is cut off or packed in another way', async () => {
  const zip = await writeZip([entry('a', 'content'), entry('b', 'more')]);
  await expect(readZip(new Blob(['x'.repeat(100)]))).rejects.toThrow('This ZIP is damaged.');
  for (const end of [10, zip.size - 30, zip.size - 1]) await expect(readZip(zip.slice(0, end))).rejects.toThrow('This ZIP is damaged.');
  const bytes = new Uint8Array(await zip.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const directory = bytes.findIndex((_, i) => i + 4 < bytes.length && view.getUint32(i, true) === 0x02014b50);
  view.setUint16(directory + 10, 14, true);
  const read = await readZip(new Blob([bytes]));
  await expect(read.get('a')!()).rejects.toThrow('packed in a way that RzWeb does not read');
});

it('holds more than 65,535 files', async () => {
  const zip = await writeZip(Array.from({ length: 65540 }, (_, i) => entry(String(i), 'x')));
  const read = await readZip(zip);
  expect(read.size).toBe(65540);
  expect(await text(await read.get('65539')!())).toBe('x');
  const end = new DataView(await zip.slice(-98).arrayBuffer());
  expect([end.getUint32(0, true), Number(end.getBigUint64(32, true)), end.getUint32(56, true)]).toEqual([0x06064b50, 65540, 0x07064b50]);
}, 60_000);

// blobs of older node versions end at four gibibytes, those of browsers don't.
it.skipIf(parseInt(process.versions.node) < 26)('holds a file above four gibibytes, and one behind it', async () => {
  // one block that is repeated. its checksum would take a minute.
  vi.mocked(crc32).mockReturnValue(0);
  const size = 4 * 2 ** 30 + 10;
  const block = new Blob([new Uint8Array(2 ** 25)]);
  const large = new Blob([...Array(128).fill(block), 'the end..!']);
  expect(large.size).toBe(size);
  const zip = await writeZip([{ name: 'large', data: large }, entry('after', 'behind it')]);
  const read = await readZip(zip);
  const found = await read.get('large')!();
  expect([found.size, await text(found.slice(-10)), await text(await read.get('after')!())]).toEqual([size, 'the end..!', 'behind it']);
}, 120_000);
