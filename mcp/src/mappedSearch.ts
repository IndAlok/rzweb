import { ToolError } from './toolError.js';
import { literal, OutputTooLarge } from './command.js';
import { FileBytes } from './fileBytes.js';
import { bytePattern, decodeText, PAGE_HITS, scanBytes, stopper, unitBytes, type ByteQuery, type Progress } from './fileSearch.js';
import { requireAddress, visibleSpans, type Address, type Span } from './location.js';
import { fileOffsetOf, type OpenFile } from './mappedPage.js';
import { parseNativeJson } from './nativeJson.js';
import type { SearchResult } from './workspaceSearch.js';

export interface MappedSearch {
  pattern: ByteQuery;
  start?: Address;
  end?: Address;
  reverse?: boolean;
  alignment?: number;
  page?: number;
  pages?: number;
}

type Read = (command: string) => { output: string; log: string };
type Range = Pick<Span, 'start' | 'end'>;
interface Watch {
  cancelled?: () => boolean;
  progress?: Progress;
  // goes on until something is found, for someone who sees how far it is and can stop it.
  patient?: boolean;
}
interface Found {
  total: number;
  matches: { at: bigint; label: string }[];
  message?: string;
  next?: string;
}

const PIECE = 1 << 20;
const MOST_BYTES = 256 << 20;

const hex = (value: bigint) => '0x' + value.toString(16);
const least = (a: bigint, b: bigint) => (a < b ? a : b);
const most = (a: bigint, b: bigint) => (a > b ? a : b);

const sizeOf = (ranges: Range[]) => ranges.reduce((sum, { start, end }) => sum + Number(end - start), 0);
const stoppedAt = (at: bigint, reverse = false) => ({ next: hex(at), message: `Searched ${reverse ? 'down' : 'up'} to ${hex(at)}.` });

// maps that touch are one range, so a match may cross them.
function readableRanges(spans: Span[], from: bigint, to: bigint) {
  const ranges: Range[] = [];
  for (const span of spans) {
    const start = most(span.start, from);
    const end = least(span.end, to);
    if (start >= end) continue;
    const last = ranges[ranges.length - 1];
    if (last?.end === start) last.end = end;
    else ranges.push({ start, end });
  }
  return ranges;
}

function readBytes(read: Read, at: bigint, size: number) {
  const text = atob(read(`p6e @! ${size} @ ${hex(at)}`).output.trim());
  if (text.length !== size) throw new Error('Rizin did not return the bytes at ' + hex(at) + '.');
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

async function findBytes(read: Read, ranges: Range[], search: MappedSearch, { cancelled = () => false, progress, patient }: Watch): Promise<Found> {
  const pattern = bytePattern(search.pattern);
  if (!pattern) throw new ToolError('invalid-pattern', 'Enter a pattern for the selected encoding or number format.');
  const { needle, mask, encoding, caseInsensitive } = pattern;
  const { reverse, alignment = 1, page = 0, pages = 1 } = search;
  // pieces share one byte less than the pattern has, so every match lies in exactly one of them.
  const step = BigInt(PIECE);
  const shared = BigInt(needle.length - 1);
  const rest = stopper(cancelled);
  const matches: Found['matches'] = [];
  const size = sizeOf(ranges);
  let total = 0;
  let searched = 0;
  let passed = 0;
  for (const { start, end } of reverse ? ranges.slice().reverse() : ranges) {
    for (let done = 0n; done < end - start; done += step) {
      const first = reverse ? most(end - done - step - shared, start) : start + done;
      const last = reverse ? end - done : least(first + step + shared, end);
      if (searched >= MOST_BYTES && (total || !patient)) return { total, matches, ...stoppedAt(reverse ? last : first, reverse) };
      await rest();
      if (passed) progress?.(passed, size);
      const bytes = readBytes(read, first, Number(last - first));
      const found = await scanBytes(FileBytes.of(bytes), needle, caseInsensitive, {
        mask, encoding, reverse, alignment, base: Number(first % BigInt(alignment)), skip: Math.max(0, page * PAGE_HITS - total), pages,
      }, cancelled);
      for (const at of found.matches.slice(0, pages * PAGE_HITS - matches.length)) {
        matches.push({ at: first + BigInt(at), label: search.pattern.text });
      }
      total += found.count;
      searched += bytes.length;
      passed += Number(least(step, end - start - done));
    }
  }
  return { total, matches };
}

const CHUNK = 1 << 14;
const MOST_CHUNKS = (64 << 20) / CHUNK;
// 0.9.1 never ends after an empty match, and one hard place must not take minutes.
const guard = '(*NOTEMPTY)(*LIMIT_MATCH=1000000)';
const prefix = 'rzweb.search';

function* windows(ranges: Range[], reverse?: boolean) {
  const step = BigInt(CHUNK);
  for (const { start, end } of reverse ? ranges.slice().reverse() : ranges) {
    for (let done = 0n; done < end - start; done += step) {
      yield reverse ? { start: most(end - done - step, start), end: end - done, limit: end }
        : { start: start + done, end: least(start + done + step, end), limit: end };
    }
  }
}

async function findText(
  read: Read, ranges: Range[], search: MappedSearch, { cancelled = () => false, progress, patient }: Watch,
): Promise<Found> {
  const { pattern: { text, encoding = 'utf8', caseInsensitive }, alignment = 1, reverse } = search;
  if (/[\x00-\x1f\x7f]/.test(text)) throw new ToolError('invalid-pattern', 'Write control characters as escapes, such as \\n.');
  const width = unitBytes(encoding);
  const expression = guard + text;
  // rizin matches window by window and checks the rest of the window for each match, so small ones are quicker.
  const shared = Math.max(256, new TextEncoder().encode(expression).length + 1) * width;
  const settings = 'search.in=io.maps,search.align=1,search.overlap=false,search.show_progress=false,cmd.hit=,log.level=3,search.prefix=' + prefix
    + `,search.str.max_length=${shared} @e:search.str.min_length=4 @e:str.search.reload=false`;
  // each match leaves a flag, and the first one a flag space.
  const hasSpace = (parseNativeJson(read('fslj').output) as { name: string }[]).some(({ name }) => name === 'search');
  const cleanUp = `f- ${prefix}.*` + (hasSpace ? '' : ';fss+ search;fs- search;fss-');

  const all = windows(ranges, reverse);
  const chunks: (Range & { limit: bigint })[] = [];
  const rest = stopper(cancelled);
  const size = sizeOf(ranges);
  const seen: { at: bigint; size: number }[] = [];
  let passed = 0;
  let stop: bigint | undefined;
  let gaveUp = false;
  for (let done = 0, count = 1;;) {
    while (chunks.length < count) {
      const next = all.next();
      if (next.done) break;
      chunks.push(next.value);
    }
    if (!chunks.length) break;
    if (seen.length >= PAGE_HITS || (done >= MOST_CHUNKS && (seen.length || !patient))) {
      stop = reverse ? chunks[0].end : chunks[0].start;
      break;
    }
    await rest();
    if (passed) progress?.(passed, size);
    const group = chunks.slice(0, patient ? count : Math.min(count, MOST_CHUNKS - done));
    if (reverse) group.reverse();
    const last = group[group.length - 1];
    const to = least(last.end + BigInt(shared), last.limit);
    let report;
    try {
      report = read(`/zj ${literal(expression)} r${caseInsensitive ? 'i' : ''} ${encoding} @e:search.from=${hex(group[0].start)},search.to=${hex(to)},${settings}`);
    } catch (error) {
      if (error instanceof OutputTooLarge && group.length > 1) {
        count = 1;
        continue;
      }
      const [, at, reason] = /failed at (\d+): ([^\n]+)/.exec(String(error)) ?? [];
      if (!reason) throw error;
      throw new ToolError('invalid-pattern', `This expression is not valid: ${reason} (character ${Number(at) - guard.length}).`);
    } finally {
      read(cleanUp);
    }
    const rows = parseNativeJson(report.output) as { address: Address; size: number }[];
    for (const row of rows) seen.push({ at: BigInt(row.address), size: row.size });
    gaveUp ||= report.log.includes('Regex matching failed');
    done += group.length;
    passed += sizeOf(group);
    chunks.splice(0, group.length);
    count = rows.length < 500 ? Math.min(count * 4, 16) : 1;
  }

  // windows share their ends, so a match can come back twice, cut short or from its middle.
  seen.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : b.size - a.size));
  const ends = Array<bigint>(width).fill(0n);
  const hits = seen.filter(({ at, size }) => {
    const unit = Number(at % BigInt(width));
    if (at < ends[unit]) return false;
    ends[unit] = at + BigInt(size);
    return (stop === undefined || reverse || at < stop) && at % BigInt(alignment) === 0n;
  });
  if (hits.length > PAGE_HITS) {
    if (reverse) hits.splice(0, hits.length - PAGE_HITS);
    stop = hits[reverse ? 0 : PAGE_HITS].at;
    hits.length = PAGE_HITS;
  }

  let block = { start: 0n, bytes: new Uint8Array() };
  const matches = hits.map(({ at, size }) => {
    const shown = Math.min(size, 256);
    if (at + BigInt(shown) > block.start + BigInt(block.bytes.length)) {
      const { end } = ranges.find((range) => at >= range.start && at < range.end)!;
      block = { start: at, bytes: readBytes(read, at, Number(least(end - at, 1n << 16n))) };
    }
    const from = Number(at - block.start);
    const label = decodeText(block.bytes.subarray(from, from + shown), encoding, false).replace(/[\x00-\x1f\x7f]/g,
      (char) => '\\x' + char.charCodeAt(0).toString(16).padStart(2, '0'));
    return { at, label: label + (shown < size ? '…' : '') };
  });
  if (reverse) matches.reverse();
  return {
    total: matches.length, matches, ...(stop === undefined ? undefined : stoppedAt(stop, reverse)),
    ...(gaveUp && { message: 'The expression needs too many steps in some places, so matches can be missing. Try a simpler one.' }),
  };
}

export async function searchMapped(
  read: Read, search: MappedSearch, rawTarget: boolean, watch: Watch = {},
): Promise<SearchResult> {
  const { page = 0, pages = 1, alignment = 1 } = search;
  if (page && search.pattern.kind === 'regex') {
    throw new ToolError('invalid-argument', 'A search for an expression has no pages. Leave page out, and search the rest from the next of a partial answer.');
  }
  if (![page, pages, alignment].every(Number.isSafeInteger) || page < 0 || pages < 1 || alignment < 1) {
    throw new ToolError('invalid-argument', 'Invalid search range or pattern.');
  }
  const from = search.start == null ? 0n : BigInt(requireAddress(search.start));
  const to = search.end == null ? 1n << 64n : BigInt(requireAddress(search.end));
  if (from >= to) throw new ToolError('invalid-argument', 'End address must follow start address.');
  const rows = parseNativeJson(read('omlj').output) as Record<string, unknown>[];
  const files = parseNativeJson(read('olj').output) as OpenFile[];
  const spans = visibleSpans(rows).filter(({ map }) => map.perm.includes('r'));
  const ranges = readableRanges(spans, from, to);
  if (!ranges.length) throw new ToolError('invalid-argument', 'No readable memory is mapped in this range.');
  const { total, matches, message, next } =
    await (search.pattern.kind === 'regex' ? findText : findBytes)(read, ranges, search, watch);
  let span = spans[0];
  const hits = matches.map(({ at, label }) => {
    if (at < span.start || at >= span.end) span = spans.find(({ start, end }) => at >= start && at < end)!;
    const offset = fileOffsetOf({ map: span.map, rows, at }, files, rawTarget);
    return { label, kind: 'bytes', source: 'Mapped memory', address: hex(at), offset: offset === null ? undefined : Number(offset) };
  });
  return { total, page, pageSize: PAGE_HITS, hits, state: message ? 'partial' : 'complete', message, next };
}
