import { sameBytes, type FileBytes } from './fileBytes.js';
import { readFileLinks } from './fileLinks.js';

export interface ByteChange {
  offset: number;
  length: number;
  before: string;
  after: string;
}

export const DIFF_PAGE = 1000;
const MOST_TEXT = 32 << 20;

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join(' ');

type Rest = (at: number) => Promise<void>;

// counts every range that differs, and lists some of them with their first bytes.
export async function compareImages(
  before: FileBytes, after: FileBytes, { skip = 0, limit = DIFF_PAGE, shown = 16 } = {}, rest: Rest = async () => {},
) {
  if (!Number.isSafeInteger(skip) || skip < 0) throw new Error('Invalid comparison page.');
  const ranges: ByteChange[] = [];
  let changed = 0;
  let count = 0;
  let open: { offset: number; end: number } | null = null;
  const close = () => {
    if (!open) return;
    const { offset, end } = open;
    changed += end - offset;
    count++;
    if (count > skip && ranges.length < limit) {
      const last = Math.min(end, offset + shown);
      ranges.push({ offset, length: end - offset, before: hex(before.slice(offset, last)), after: hex(after.slice(offset, last)) });
    }
    open = null;
  };
  const add = (offset: number, end: number) => {
    if (open?.end === offset) open.end = end;
    else {
      close();
      open = { offset, end };
    }
  };
  for (const [at, a, b] of before.pairs(after)) {
    await rest(at);
    if (sameBytes(a, b)) continue;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      const start = i;
      while (i < a.length && a[i] !== b[i]) i++;
      add(at + start, at + i);
    }
  }
  if (before.size !== after.size) add(Math.min(before.size, after.size), Math.max(before.size, after.size));
  close();
  return { changed, count, ranges, truncated: count > ranges.length };
}

export type ImageDiff = Awaited<ReturnType<typeof compareImages>>;

// all ranges with all their bytes. together with the new size they turn one file into the other.
export async function everyChange(before: FileBytes, after: FileBytes, rest?: Rest): Promise<ImageDiff> {
  const { changed, count } = await compareImages(before, after, { limit: 0 }, rest);
  if (count * 100 + changed * 6 > MOST_TEXT) {
    throw new Error(`${changed} bytes in ${count} ranges differ. That is too much for one export, so save both files instead.`);
  }
  return compareImages(before, after, { limit: Infinity, shown: Infinity }, rest);
}

// one page of the ranges, each with the addresses in the new file that show its first byte.
export async function changedRanges(
  before: FileBytes, after: FileBytes, rawTarget: boolean, run: (command: string) => string, offset = 0, limit = 50, rest?: Rest,
) {
  const { changed, count, ranges } = await compareImages(before, after, { skip: offset, limit, shown: 256 }, rest);
  const { addressesOf } = readFileLinks(run, after.size, rawTarget);
  const items = ranges.map((range) => ({
    offset: range.offset, length: range.length, addresses: addressesOf(range.offset),
    before: range.before.replace(/ /g, ''), after: range.after.replace(/ /g, ''),
  }));
  return { baseline_size: before.size, size: after.size, changed, items, total: count, offset, limit };
}
