import { describe, expect, it } from 'vitest';
import { FileBytes, type ByteSource } from '../../../../mcp/src/fileBytes';
import { imageHash, packImage, unpackImage, type BlockDelta } from '../../../../mcp/src/revisionImage';

const GiB = 2 ** 30;
// a file of any size whose bytes follow from their position.
function made(size: number) {
  const reads: [number, number][] = [];
  const source: ByteSource = {
    size,
    read(at, target) {
      if (at < 0 || at + target.length > size) throw new Error('read past the end');
      reads.push([at, target.length]);
      for (let i = 0; i < target.length; i++) target[i] = (at + i) / 4096 % 251 + (at + i) % 7;
    },
  };
  return { reads, original: new FileBytes(source) };
}
const bytes = (...values: number[]) => Uint8Array.from(values);
const same = (a: FileBytes, b: FileBytes, at: number, length = 20000) =>
  expect(Buffer.compare(a.slice(at, at + length), b.slice(at, at + length))).toBe(0);

describe('the stored form of a changed large file', () => {
  it('keeps the changed blocks alone, wherever they are', async () => {
    const { original, reads } = made(5 * GiB + 100);
    const image = original.copy().write(8000, bytes(1, 2)).write(4.5 * GiB, bytes(3)).write(5 * GiB + 99, bytes(4));
    reads.length = 0;
    const stored = packImage('a', original, image) as BlockDelta;
    expect(reads.reduce((sum, [, length]) => sum + length, 0)).toBeLessThan(20000);
    expect(stored).toMatchObject({ format: 'pages-v2', artifactHash: 'a', size: original.size, kept: original.size });
    expect([...stored.pages]).toEqual([1, 4.5 * GiB / 4096, 5 * GiB / 4096]);
    expect(stored.bytes).toHaveLength(8192 + 100);
    const again = unpackImage(stored, original);
    for (const at of [0, 4.5 * GiB - 4000, 5 * GiB - 4000]) same(again, image, at);
    expect(await imageHash('a', packImage('a', original, again))).toBe(await imageHash('a', stored));
  });

  it('is nothing when every change was taken back', async () => {
    const { original } = made(3 * GiB);
    const [before, tail] = [original.slice(500, 502), original.slice(3 * GiB - 5000)];
    const undone = original.copy().write(500, bytes(1, 2)).write(500, before);
    expect(packImage('a', original, undone)).toBeUndefined();
    const restored = original.copy().resize(3 * GiB - 5000).resize(3 * GiB).write(3 * GiB - 5000, tail);
    expect(packImage('a', original, restored)).toBeUndefined();
    expect(await imageHash('a', undefined)).toBe('a');
  });

  it('knows equal bytes by the same hash, and says that it is not the hash of the file', async () => {
    const { original } = made(2 * GiB);
    const hash = (image: FileBytes) => imageHash('a', packImage('a', original, image));
    const image = original.copy().write(100, bytes(9, 9)).write(GiB, bytes(8));
    const other = original.copy().write(GiB, bytes(7)).write(GiB, bytes(8)).write(100, bytes(9, 9));
    expect(await hash(image)).toMatch(/^changed-blocks:[0-9a-f]{64}$/);
    expect(await hash(other)).toBe(await hash(image));
    expect(await hash(other.copy().write(5, bytes(200)))).not.toBe(await hash(image));
    expect(await imageHash('b', packImage('b', original, image))).not.toBe(await hash(image));
  });

  it('keeps a file that was cut off or made longer', async () => {
    const { original, reads } = made(3 * GiB);
    for (const image of [
      original.copy().resize(2 * GiB + 5),
      original.copy().resize(2 * GiB + 5).resize(3 * GiB),
      original.copy().resize(3 * GiB + 10_000_000, 0xff),
      original.copy().resize(3 * GiB + 10_000_000).write(3 * GiB + 5000, bytes(1)),
      original.copy().resize(1000),
    ]) {
      reads.length = 0;
      const stored = packImage('a', original, image) as BlockDelta;
      expect(stored.bytes.length + stored.pages.byteLength * 2).toBeLessThan(40_000);
      expect(reads.length).toBeLessThan(5);
      const again = unpackImage(stored, original);
      expect(again.size).toBe(image.size);
      for (const at of [0, 2 * GiB - 4000, 3 * GiB - 4000, image.size - 9000]) if (at < image.size) same(again, image, Math.max(0, at));
      expect(await imageHash('a', packImage('a', original, again))).toBe(await imageHash('a', stored));
    }
  });

  it('refuses a record that does not fit', () => {
    const { original } = made(2 * GiB);
    const stored = packImage('a', original, original.copy().write(100, bytes(9)).write(5000, bytes(9))) as BlockDelta;
    const wrong: Partial<BlockDelta>[] = [
      { size: -1 }, { size: 1.5 }, { kept: 3 * GiB }, { pages: Uint32Array.of(1, 0) }, { pages: Uint32Array.of(0) }, { pages: Uint32Array.of(0, 2 ** 31) },
      { blocks: Uint32Array.of(0, 5) }, { bytes: stored.bytes.slice(1) }, { bytes: new Uint8Array(9000) },
    ];
    for (const part of wrong) expect(() => unpackImage({ ...stored, ...part }, original), JSON.stringify(part)).toThrow('Invalid revision');
  });
});
