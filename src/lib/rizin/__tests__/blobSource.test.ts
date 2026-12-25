import { afterEach, expect, it, vi } from 'vitest';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { openBytes, toBlob } from '../blobSource';

const MiB = 2 ** 20;
// each 256 bytes have a value of their own.
const valueAt = (at: number) => Math.floor(at / 256) * 7 & 255;

// a file that the browser reads from the disk whenever it is asked for a part of it.
function onDisk(size: number) {
  const state = { size, changed: new Map<number, number>(), refused: false, reads: [] as [number, number][] };
  class Part {
    constructor(readonly from: number, readonly size: number) {}
    slice(start: number, end: number) {
      return new Part(this.from + start, Math.max(0, Math.min(end, this.size) - start));
    }
  }
  vi.stubGlobal('FileReaderSync', class {
    readAsArrayBuffer({ from, size }: Part) {
      if (state.refused) throw new DOMException('The file could not be read', 'NotReadableError');
      state.reads.push([from, size]);
      const bytes = new Uint8Array(Math.max(0, Math.min(size, state.size - from)));
      for (let i = 0; i < bytes.length;) {
        const end = i + 256 - (from + i) % 256;
        bytes.fill(valueAt(from + i), i, end);
        i = end;
      }
      for (const [at, value] of state.changed) if (at >= from) bytes[at - from] = value;
      return bytes.buffer;
    }
  });
  return { state, file: Object.assign(new Part(0, size), { name: 'disk.img' }) as unknown as File, stored: new Part(0, size) as unknown as Blob };
}
afterEach(() => vi.unstubAllGlobals());

it('reads a large file in pieces, and a small one at once', async () => {
  const { state, file } = onDisk(3 * 1024 * MiB + 5);
  const bytes = await openBytes(file);
  expect(state.reads).toEqual([]);
  expect(bytes.size).toBe(file.size);
  expect([...bytes.slice(file.size - 7)]).toEqual([-2, -1, 0, 1, 2, 3, 4].map((at) => valueAt(3 * 1024 * MiB + at)));
  expect(state.reads).toEqual([[3 * 1024 * MiB - 2 ** 18, 2 ** 18], [3 * 1024 * MiB, 5]]);

  const small = await openBytes(new File([Uint8Array.of(1, 2, 3)], 'small.bin'));
  expect([...small.whole()]).toEqual([1, 2, 3]);
  expect([...(await openBytes(Uint8Array.of(4, 5))).whole()]).toEqual([4, 5]);
});

it('says so when the file on the disk was cut off or cannot be read', async () => {
  const { state, file, stored } = onDisk(200 * MiB);
  const bytes = await openBytes(file);
  state.size = 100;
  const gone = 'disk.img was changed, moved or deleted while it was open. Open it again.';
  expect(() => bytes.slice(0, 200)).toThrow(gone);
  state.size = 200 * MiB;
  expect(bytes.slice(0, 1)).toHaveLength(1);
  state.refused = true;
  expect(() => bytes.slice(MiB, MiB + 1)).toThrow(gone);
  const saved = await openBytes(stored);
  expect(() => saved.slice(0, 1)).toThrow('The browser can no longer read this file from its storage. Reload the page.');
});

it('notices bytes of the file on the disk that are not the ones it read before', async () => {
  const { state, file } = onDisk(200 * MiB);
  const bytes = await openBytes(file);
  const first = bytes.slice(0, 100);
  // enough other parts that the first one has to be read again.
  for (let at = MiB; at < 80 * MiB; at += 2 ** 18) bytes.slice(at, at + 1);
  expect(Buffer.compare(bytes.slice(0, 100), first)).toBe(0);
  for (let at = MiB; at < 80 * MiB; at += 2 ** 18) bytes.slice(at, at + 1);
  state.changed.set(200_000, valueAt(200_000) ^ 1);
  expect(() => bytes.slice(0, 100)).toThrow('disk.img was changed, moved or deleted while it was open.');
});

it('is saved as it is after it was cut off, made longer and written', async () => {
  const data = Uint8Array.from({ length: 20_000 }, (_, i) => i % 251 + 1);
  const read = (at: number, target: Uint8Array) => target.set(data.subarray(at, at + target.length));
  for (const source of [{ data, size: data.length, read }, { blob: new Blob([data]), size: data.length, read }]) {
    const file = new FileBytes(source).resize(9_000).resize(9_000 + 2.5 * MiB);
    file.write(100, Uint8Array.of(1, 2, 3));
    file.write(9_000 + 2 * MiB, Uint8Array.of(4, 5));
    const saved = new Uint8Array(await toBlob(file).arrayBuffer());
    expect(saved.length).toBe(file.size);
    expect(Buffer.compare(saved, file.whole())).toBe(0);
  }
});
