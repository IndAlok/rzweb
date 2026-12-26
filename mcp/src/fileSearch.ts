import { CHUNK, type FileBytes } from './fileBytes.js';
import { halfWidth } from './location.js';
import { ToolError } from './toolError.js';

export const textEncodings = {
  ascii: 'ASCII', utf8: 'UTF-8', utf16le: 'UTF-16 LE', utf16be: 'UTF-16 BE', utf32le: 'UTF-32 LE', utf32be: 'UTF-32 BE',
} as const;
export type TextEncoding = keyof typeof textEncodings;

export interface SearchOptions {
  mask?: Uint8Array;
  alignment?: number;
  // the address of the first byte, where that is not a file offset.
  base?: number;
  reverse?: boolean;
  start?: number;
  end?: number;
  page?: number;
  // how many pages one answer brings.
  pages?: number;
  skip?: number;
  encoding?: TextEncoding;
}

export const PAGE_HITS = 10000;

export function parsePattern(input: string) {
  const pattern = halfWidth(input).replace(/\s+/g, '').toLowerCase();
  if (!/^[a-f0-9?]+$/.test(pattern) || pattern.length % 2 !== 0) return null;
  const needle = new Uint8Array(pattern.length / 2);
  const mask = new Uint8Array(needle.length);
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === '?') continue;
    const shift = i % 2 ? 0 : 4;
    needle[i >> 1] |= Number.parseInt(pattern[i], 16) << shift;
    mask[i >> 1] |= 15 << shift;
  }
  return { needle, mask, caseInsensitive: false };
}

export type Progress = (done: number, total: number) => void;

// lets messages in during a long search, and ends it when nobody waits for it any more.
export function stopper(cancelled: () => boolean, message = 'Search cancelled') {
  let paused = performance.now();
  return async () => {
    if (performance.now() - paused > 30) {
      await new Promise<void>(done => setTimeout(done, 0));
      paused = performance.now();
    }
    if (cancelled()) throw new Error(message);
  };
}

// how many bytes are read before others get their turn.
const PAUSE = 1 << 16;

export async function scanBytes(
  file: FileBytes,
  needle: Uint8Array,
  foldAscii: boolean,
  options: SearchOptions = {},
  cancelled = () => false,
  progress?: Progress,
) {
  const { mask, start = 0, end = file.size, alignment = 1, base = 0, reverse, page = 0, pages = 1, skip = page * PAGE_HITS, encoding } = options;
  if (
    !needle.length ||
    (mask && mask.length !== needle.length) ||
    needle.length % unitBytes(encoding) !== 0 ||
    ![start, end, alignment, page, pages].every(Number.isSafeInteger) ||
    alignment <= 0 ||
    page < 0 ||
    pages < 1 ||
    start < 0 ||
    end > file.size ||
    start > end
  ) {
    throw new ToolError('invalid-argument', 'Invalid search range or pattern.');
  }
  // follows every match that has begun, one bit for each, so repeated data costs no more than other data.
  const length = needle.length;
  const words = (length + 31) >>> 5;
  const fits = fittingBytes(needle, words, foldAscii, { mask, encoding, reverse });
  const running = new Int32Array(words);
  const ending = 1 << ((length - 1) & 31);
  const second = length > 1 ? 2 : 0;
  const step = reverse ? -1 : 1;
  const matches: number[] = [];
  let begun = 0;
  let longer = 1;
  let count = 0;
  const rest = stopper(cancelled);
  const part = new Uint8Array(Math.min(CHUNK, end - start));
  // its state is in variables of its own, which is several times faster.
  const scan = (first: number, at: number, stop: number) => {
    let now = begun;
    let reach = longer;
    for (; at !== stop; at += step) {
      // nothing has begun: goes straight to the next two bytes that can begin a match.
      if (!now && reach === 1) {
        for (let here = fits[part[at]]; at !== stop - step; at += step) {
          const next = fits[part[at + step]];
          if (here & 1 && (next & second) === second) break;
          here = next;
        }
      }
      const row = part[at];
      let carry = now >>> 31;
      now = ((now << 1) | 1) & fits[row];
      let ended = now;
      if (words > 1) {
        if (!carry && reach === 1) continue;
        const last = Math.min(reach + 1, words);
        reach = 1;
        for (let word = 1; word < last; word++) {
          const state = running[word];
          running[word] = ((state << 1) | carry) & fits[word * 256 + row];
          carry = state >>> 31;
          if (running[word]) reach = word + 1;
        }
        ended = reach === words ? running[words - 1] : 0;
      }
      if (!(ended & ending)) continue;
      const match = first + (reverse ? at : at - length + 1);
      if ((base + match) % alignment) continue;
      if (count >= skip && matches.length < pages * PAGE_HITS) matches.push(match);
      count++;
    }
    begun = now;
    longer = reach;
  };
  for (let done = 0; done < end - start; done += part.length) {
    const size = Math.min(part.length, end - start - done);
    const first = reverse ? end - done - size : start + done;
    file.read(first, part.subarray(0, size));
    for (let left = size; left > 0;) {
      if (left % PAUSE === 0) {
        await rest();
        progress?.(done + size - left, end - start);
      }
      const next = left - (left % PAUSE || PAUSE);
      if (reverse) scan(first, left - 1, next - 1);
      else scan(first, size - left, size - next);
      left = next;
    }
  }
  if (cancelled()) throw new Error('Search cancelled');
  return { matches, count };
}

export const unitBytes = (encoding?: TextEncoding) => (encoding?.startsWith('utf16') ? 2 : encoding?.startsWith('utf32') ? 4 : 1);

// for each byte value, one bit for every position of the pattern that takes it. only ascii is folded,
// and in a wider unit that is the low byte beside zeros.
function fittingBytes(needle: Uint8Array, words: number, foldAscii: boolean, { mask, encoding, reverse }: SearchOptions) {
  const fits = new Int32Array(256 * words);
  const width = unitBytes(encoding);
  const low = encoding?.endsWith('be') ? width - 1 : 0;
  const fold = (byte: number) => (byte >= 65 && byte <= 90 ? byte + 32 : byte);
  for (let i = 0; i < needle.length; i++) {
    const position = reverse ? needle.length - 1 - i : i;
    const unit = i - (i % width);
    const ascii = foldAscii && i % width === low && needle.subarray(unit, unit + width).every((byte, at) => at === low || !byte);
    for (let byte = 0; byte < 256; byte++) {
      const differs = ascii ? fold(byte) ^ fold(needle[i]) : byte ^ needle[i];
      if ((differs & (mask?.[i] ?? 255)) === 0) fits[(position >>> 5) * 256 + byte] |= 1 << (position & 31);
    }
  }
  return fits;
}

export interface ByteQuery {
  text: string;
  // an expression is for mapped memory only, where rizin matches it.
  kind: 'hex' | 'string' | 'int' | 'float' | 'regex';
  encoding?: TextEncoding;
  caseInsensitive?: boolean;
  intWidth?: 1 | 2 | 4 | 8;
  floatWidth?: 32 | 64;
  bigEndian?: boolean;
}

interface BytePattern {
  needle: Uint8Array;
  mask?: Uint8Array;
  encoding?: TextEncoding;
  caseInsensitive: boolean;
}

function encodeText(text: string, encoding: TextEncoding) {
  const width = unitBytes(encoding);
  if (width === 1) return new TextEncoder().encode(text);
  const units = width === 4 ? Array.from(text, (char) => char.codePointAt(0)!) : Array.from({ length: text.length }, (_, i) => text.charCodeAt(i));
  const bytes = new Uint8Array(units.length * width);
  const view = new DataView(bytes.buffer);
  const little = encoding.endsWith('le');
  units.forEach((unit, i) => (width === 4 ? view.setUint32(i * 4, unit, little) : view.setUint16(i * 2, unit, little)));
  return bytes;
}

// fails when the bytes are not text in this encoding, unless told to show a replacement for them.
export function decodeText(bytes: Uint8Array, encoding: TextEncoding, fatal = true) {
  if (encoding === 'ascii' && fatal && bytes.some((byte) => byte > 127)) throw new TypeError('Not ASCII.');
  const width = unitBytes(encoding);
  if (width < 4) {
    const label = width === 1 ? 'utf-8' : encoding === 'utf16le' ? 'utf-16le' : 'utf-16be';
    return new TextDecoder(label, { fatal, ignoreBOM: true }).decode(bytes);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let text = '';
  for (let at = 0; at < bytes.length; at += 4) {
    const point = at + 4 > bytes.length ? -1 : view.getUint32(at, encoding === 'utf32le');
    const valid = point >= 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff);
    if (!valid && fatal) throw new TypeError('Not UTF-32.');
    text += valid ? String.fromCodePoint(point) : '\ufffd';
  }
  return text;
}

export function bytePattern(query: ByteQuery): BytePattern | null {
  const { text, kind, encoding = 'utf8', caseInsensitive = false, intWidth = 4, floatWidth = 32, bigEndian = false } = query;
  if (kind === 'hex') return parsePattern(text);
  if (kind === 'string') {
    if (!text) return null;
    if (encoding === 'ascii' && /[^\x00-\x7f]/.test(text)) return null;
    return { needle: encodeText(text, encoding), caseInsensitive, encoding };
  }
  const input = halfWidth(text).trim();
  if (kind === 'int' && /^-?(0x[0-9a-f]+|\d+)$/i.test(input)) {
    const limit = (1n << BigInt(intWidth * 8)) - 1n;
    const value = input.startsWith('-') ? -BigInt(input.slice(1)) : BigInt(input);
    if (value > limit || value < -((limit + 1n) >> 1n)) return null;
    const encoded = value & limit;
    const needle = new Uint8Array(intWidth);
    const view = new DataView(needle.buffer);
    if (intWidth === 1) view.setUint8(0, Number(encoded));
    else if (intWidth === 2) view.setUint16(0, Number(encoded), !bigEndian);
    else if (intWidth === 4) view.setUint32(0, Number(encoded), !bigEndian);
    else view.setBigUint64(0, encoded, !bigEndian);
    return { needle, caseInsensitive: false };
  }
  if (kind !== 'float' || !input) return null;
  const value = floatWidth === 32 ? Math.fround(Number(input)) : Number(input);
  // a number too large or too small for the width would be searched as infinity or zero.
  if (!Number.isFinite(value) || (!value && /[1-9]/.test(input.split(/e/i)[0]))) return null;
  const needle = new Uint8Array(floatWidth / 8);
  const view = new DataView(needle.buffer);
  if (floatWidth === 32) view.setFloat32(0, value, !bigEndian);
  else view.setFloat64(0, value, !bigEndian);
  return { needle, caseInsensitive: false };
}
