import { checksums, maxChecksumBytes } from './checksum.js';
import { crc32 } from './containers/checksums.js';
import type { FileBytes } from './fileBytes.js';
import { list } from './nativeJson.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

// iT hashes files up to this size. changing bin.hashlimit has no effect.
export const nativeHashLimit = 10 * 2 ** 20;
// about eight seconds.
const limit = 256 * 2 ** 20;
const PIECE = 8 * 2 ** 20;

// iT reads the selected file, which can be another opened one.
function selectedSize(run: Run) {
  const files = list(run, 'olj') as { raised: boolean; size: number }[];
  return files.find(({ raised }) => raised)?.size ?? 0;
}

function byHand(run: Run, size: number) {
  if (size > maxChecksumBytes) return 'rz-hash of an installed Rizin reads files of any size.';
  const block = size > Number(run('bm').trim()) ? `bm ${size}; ` : '';
  return `${block}ph sha256 @e:io.va=false @! ${size} @ 0 calculates one of them, phl lists the others.`;
}

export function hashAdvice(run: Run) {
  const size = selectedSize(run);
  return size > nativeHashLimit
    ? `iT calculates hashes only for files up to 10 MiB, whatever bin.hashlimit says. ${byHand(run, size)}` : undefined;
}

export function hashNames(run: Run) {
  const size = selectedSize(run);
  if (size > limit) throw new ToolError('too-large', `The hashes of a file above 256 MiB are not calculated by themselves. ${byHand(run, size)}`);
  return [...new Set(run('e bin.hashes.default').split(',').map(name => name.trim()).filter(Boolean))];
}

// rizin's crc32 works bit by bit and takes longer than all other hashes together.
function quickCrc32(image: FileBytes) {
  let crc = 0;
  for (let at = 0; at < image.size; at += PIECE) crc = crc32(image.slice(at, at + PIECE), crc);
  return crc.toString(16).padStart(8, '0');
}

export function fileHash(run: Run, image: FileBytes, name: string) {
  const size = selectedSize(run);
  if (name === 'crc32' && size === image.size) return { name, value: quickCrc32(image) };
  const [{ value }] = checksums(run, { space: 'file', address: '0x0' }, [name], size).checksums;
  return { name, value: value.includes('.') ? Number(value).toFixed(6) : value };
}

export function largeFileHashes(run: Run, image: FileBytes) {
  return selectedSize(run) > nativeHashLimit ? hashNames(run).map(name => fileHash(run, image, name)) : undefined;
}
