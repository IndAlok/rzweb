import { BLOCK, FileBytes, sameBytes, wholeFileBytes } from './fileBytes.js';
import { joinBytes } from './projectBundle.js';
import { sha256 } from './sha256.js';

// Each checkpoint is independent of its parents. Dense or resized images keep
// the old full-image representation so the delta never exceeds the file size.
const PAGE = 1024;
export interface PageDelta {
  format: 'pages-v1';
  artifactHash: string;
  pages: Uint32Array;
  bytes: Uint8Array;
}

// a file above the bound is never stored a second time.
export interface BlockDelta {
  format: 'pages-v2';
  artifactHash: string;
  size: number;
  // how much of the original still shows. behind it are zeros and changed blocks.
  kept: number;
  // the numbers of the changed blocks, and which one of the stored blocks each of them is.
  pages: Uint32Array;
  blocks: Uint32Array;
  bytes: Uint8Array;
}

export type StoredImage = Uint8Array | PageDelta | BlockDelta;

export const isLarge = (...files: { size: number }[]) => files.some(({ size }) => size > wholeFileBytes);

function packBlocks(artifactHash: string, original: FileBytes, image: FileBytes): BlockDelta | undefined {
  const { kept, blocks } = (image.source === original.source ? image : original.changedTo(image)).changes();
  if (!blocks.length && image.size === original.size && kept === image.size) return undefined;
  const stored = new Map<ArrayBufferLike, number>();
  const parts: Uint8Array[] = [];
  const places = blocks.map(([, block]) => {
    const known = stored.get(block.buffer) ?? parts.push(block) - 1;
    stored.set(block.buffer, known);
    return known;
  });
  return {
    format: 'pages-v2', artifactHash, size: image.size, kept,
    pages: Uint32Array.from(blocks, ([index]) => index), blocks: Uint32Array.from(places), bytes: joinBytes(parts),
  };
}

const HASHED = 256;
const CHANGED = 'changed-blocks:';
// what a changed large file is known by, without reading the rest of it: the hash of its original and of everything
// that differs from it. two files with the same one are equal byte for byte.
async function blocksHash({ artifactHash, size, kept, pages, blocks, bytes }: BlockDelta) {
  const hashes = [];
  for (let at = 0; at < pages.length; at += HASHED) {
    const content = Array.from(pages.subarray(at, at + HASHED), (page, i) => {
      const start = blocks[at + i] * BLOCK;
      return bytes.subarray(start, start + Math.min(BLOCK, size - page * BLOCK));
    });
    hashes.push(await sha256(joinBytes(content)));
  }
  const numbers = new TextEncoder().encode(JSON.stringify([artifactHash, size, kept, Array.from(pages), hashes]));
  return CHANGED + await sha256(numbers);
}

// the hash that a project keeps of its current bytes.
export async function imageHash(artifactHash: string, stored: StoredImage | undefined, image?: FileBytes) {
  if (!stored) return artifactHash;
  if (!(stored instanceof Uint8Array) && stored.format === 'pages-v2') return blocksHash(stored);
  return sha256(image!.whole());
}

// how a file that people read names these bytes. a large private file has no hash.
export function hashFields(hash: string): { sha256?: string; changedBlocks?: string } {
  if (hash.startsWith(CHANGED)) return { changedBlocks: hash.slice(CHANGED.length) };
  return hash ? { sha256: hash } : {};
}

export function packImage(artifactHash: string, original: FileBytes, image: FileBytes): StoredImage | undefined {
  if (isLarge(original, image)) return packBlocks(artifactHash, original, image);
  if (image.size !== original.size) return image.slice();
  const pages: number[] = [];
  const changed: Uint8Array[] = [];
  let size = 0;
  for (const [at, before, after] of original.pairs(image)) {
    for (let start = 0; start < after.length; start += PAGE) {
      const page = after.subarray(start, start + PAGE);
      if (sameBytes(before.subarray(start, start + PAGE), page)) continue;
      pages.push(at + start);
      size += page.length;
      if (size + pages.length * 4 >= image.size) return image.slice();
      changed.push(page.slice());
    }
  }
  if (!pages.length) return undefined;
  const bytes = new Uint8Array(size);
  changed.forEach((page, index) => bytes.set(page, index * PAGE));
  return { format: 'pages-v1', artifactHash, pages: Uint32Array.from(pages), bytes };
}

const count = (value: unknown, limit: number) => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= limit;

function unpackBlocks({ size, kept, pages, blocks, bytes }: BlockDelta, original: FileBytes) {
  if (![pages, blocks].every((list) => list instanceof Uint32Array && list.length === pages.length) || !(bytes instanceof Uint8Array) ||
      !count(size, Number.MAX_SAFE_INTEGER) || !count(kept, Math.min(size, original.size))) throw new Error('Invalid revision image.');
  const image = original.copy().resize(kept).resize(size);
  // each one is held once, however many places it has.
  const parts = Array.from({ length: Math.ceil(bytes.length / BLOCK) }, (_, i) => bytes.slice(i * BLOCK, (i + 1) * BLOCK));
  const last = parts.length - 1;
  if (last >= 0 && parts[last].length < BLOCK) parts[last] = joinBytes([parts[last], new Uint8Array(BLOCK - parts[last].length)]);
  let used = 0;
  let previous = -1;
  pages.forEach((page, i) => {
    const place = blocks[i];
    if (page <= previous || page * BLOCK >= size || place > used) throw new Error('Invalid revision page.');
    const length = Math.min(BLOCK, size - page * BLOCK);
    if (place * BLOCK + length > bytes.length) throw new Error('Invalid revision byte count.');
    image.place(page, parts[place]);
    used = Math.max(used, place + 1);
    previous = page;
  });
  if (used !== parts.length) throw new Error('Invalid revision byte count.');
  return image;
}

export function unpackImage(stored: StoredImage, original: FileBytes) {
  if (stored instanceof Uint8Array) return original.changedTo(FileBytes.of(stored));
  if (stored.format === 'pages-v2') return unpackBlocks(stored, original);
  if (
    stored.format !== 'pages-v1' ||
    !(stored.pages instanceof Uint32Array) ||
    !(stored.bytes instanceof Uint8Array) ||
    !stored.pages.length
  )
    throw new Error('Invalid revision image.');
  const image = original.copy();
  let consumed = 0;
  let previous = -1;
  for (const start of stored.pages) {
    if (start <= previous || start % PAGE || start >= image.size) throw new Error('Invalid revision page.');
    const end = consumed + Math.min(PAGE, image.size - start);
    if (end > stored.bytes.length) throw new Error('Invalid revision byte count.');
    image.write(start, stored.bytes.subarray(consumed, end));
    previous = start;
    consumed = end;
  }
  if (consumed !== stored.bytes.length) throw new Error('Invalid revision byte count.');
  return image;
}
