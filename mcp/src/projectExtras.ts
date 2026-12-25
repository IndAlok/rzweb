import { trimLog, type LogEntry } from './changeLog.js';
import type { EditSnapshot } from './editHistory.js';
import { isLayout, type TextLayout } from './containers/hexText.js';
import { readElfDebugIdentity, type CompanionRecords } from './elfCompanion.js';
import { checkFileSize, FileBytes } from './fileBytes.js';
import { address64, addressValue } from './location.js';
import { joinBytes, u32, type ProjectBundle } from './projectBundle.js';
import { textEncodings } from './fileSearch.js';
import { imageHash, packImage, unpackImage, type StoredImage } from './revisionImage.js';
import { recordDomains, type SavedQuery } from './workspaceSearch.js';

export const notesLimit = 65536;

export interface Workspace {
  // free text about the whole project.
  notes?: string;
  tags?: string[];
  searches?: SavedQuery[];
  bookmarks?: { address: number | string; name: string }[];
  debug?: CompanionRecords;
  // what each edit did.
  log?: LogEntry[];
  // how the text was written that the file came from.
  text?: TextLayout;
}

export interface ProjectExtras extends Workspace {
  original?: FileBytes;
  edits?: EditSnapshot;
}

const PAGE = 1024;
const invalid = () => new Error('The project file has invalid workspace data.');

const bytesOf = ({ buffer, byteOffset, byteLength }: Uint32Array) => new Uint8Array(buffer, byteOffset, byteLength);

// u32 length, json, then the bytes it describes: the original (complete, or only the pages that differ
// from the current image) and the two sides of each edit.
export function encodeExtras({ original, edits, ...workspace }: Omit<ProjectExtras, 'original'> & { original?: FileBytes | StoredImage }, image: FileBytes) {
  const header: Record<string, unknown> = {};
  const bytes: Uint8Array[] = [];
  for (const [name, value] of Object.entries(workspace)) {
    if (value && !(Array.isArray(value) && !value.length)) header[name] = value;
  }
  const packed = original instanceof FileBytes ? packImage('', image, original) : original;
  if (packed instanceof Uint8Array) {
    header.original = { size: packed.length };
    bytes.push(packed);
  } else if (packed?.format === 'pages-v2') {
    const { size, kept, pages, blocks, bytes: content } = packed;
    header.original = { size, kept, blocks: pages.length, bytes: content.length };
    bytes.push(bytesOf(pages), bytesOf(blocks), content);
  } else if (packed) {
    header.original = { size: image.size, pages: Array.from(packed.pages) };
    bytes.push(packed.bytes);
  }
  if (edits?.edits.length) {
    const spans = edits.edits.map(({ offset, before, after }) => [offset, before.length, after.length]);
    header.edits = { index: edits.index, spans };
    for (const { before, after } of edits.edits) bytes.push(before, after);
  }
  if (!Object.keys(header).length) return undefined;
  const record = new TextEncoder().encode(JSON.stringify(header));
  return joinBytes([u32(record.length), record, ...bytes]);
}

// the original shares what it can with the file that belongs to the extras.
export async function decodeExtras(
  { extras, metadata }: Pick<ProjectBundle, 'extras' | 'metadata'>, file: FileBytes,
): Promise<ProjectExtras> {
  if (!extras) return {};
  let at = 0;
  const take = (size: unknown) => {
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || at + size > extras.length) throw invalid();
    at += size;
    return extras.slice(at - size, at);
  };
  const length = new DataView(take(4).buffer).getUint32(0, true);
  let header;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(take(length)));
  } catch {
    throw invalid();
  }
  const { original: image, edits: journal, ...rest } = header ?? {};

  let original: FileBytes | undefined;
  if (image) {
    const artifactHash = metadata?.workingHash ?? '';
    let stored: StoredImage;
    if (image.pages) {
      if (image.size !== file.size || !Array.isArray(image.pages)) throw invalid();
      const size = image.pages.reduce((sum: number, start: number) => sum + Math.min(PAGE, image.size - start), 0);
      stored = { format: 'pages-v1', artifactHash, pages: Uint32Array.from(image.pages), bytes: take(size) };
    } else if (image.kept !== undefined) {
      const [pages, blocks] = [take(4 * image.blocks), take(4 * image.blocks)].map(({ buffer }) => new Uint32Array(buffer));
      stored = { format: 'pages-v2', artifactHash, size: image.size, kept: image.kept, pages, blocks, bytes: take(image.bytes) };
    } else stored = take(image.size);
    original = unpackImage(stored, file);
    checkFileSize(original.size);
    if (await imageHash(artifactHash, stored, original) !== metadata?.originalHash) throw new Error('The original file in the project does not match its hash.');
  }

  let edits: EditSnapshot | undefined;
  if (journal) {
    if (!Array.isArray(journal.spans) || journal.spans.length > 256 || !journal.spans.every(Array.isArray)) throw invalid();
    const list = journal.spans.map(([offset, before, after]: number[]) => ({ offset, before: take(before), after: take(after) }));
    edits = { index: journal.index, edits: list };
  }
  if (at !== extras.length) throw invalid();
  return { ...checkWorkspace(rest, original ?? file), original, edits };
}

const text = (value: unknown) => typeof value === 'string';
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const flag = (value: unknown) => optional(value, (item) => typeof item === 'boolean');
const position = (value: unknown) => optional(value, (item) => addressValue(item) !== null);
const oneOf = (...allowed: unknown[]) => (value: unknown) => allowed.includes(value);

function validQuery(query: any) {
  if (query?.mode === 'records') {
    const { domain, query: words, caseSensitive, exact, functionAddress, start, end, reverse, whole } = query.search ?? {};
    return Object.keys(recordDomains).includes(domain) && text(words) && [caseSensitive, exact, reverse, whole].every(flag) &&
      [functionAddress, start, end].every(position);
  }
  const { pattern, start, end, reverse, alignment } = query ?? {};
  const kinds = query?.mode === 'mapped' ? ['regex'] : query?.mode === 'bytes' ? [] : null;
  return kinds !== null && text(pattern?.text) && oneOf('hex', 'string', 'int', 'float', ...kinds)(pattern.kind) &&
    optional(pattern.encoding, oneOf(...Object.keys(textEncodings))) &&
    [pattern.caseInsensitive, pattern.bigEndian, reverse].every(flag) &&
    [pattern.intWidth, pattern.floatWidth].every((width) => optional(width, oneOf(1, 2, 4, 8, 32, 64))) &&
    [start, end].every(position) && optional(alignment, (value) => Number.isSafeInteger(value) && Number(value) > 0);
}

function validDebug(debug: any, original: FileBytes) {
  const { reports, fileName, identity } = debug;
  if (!text(fileName) || !['ixfj', 'ixj', 'isj'].every((name) => Array.isArray(reports?.[name]) && reports[name].length <= 100000))
    return false;
  const { buildId, debugLink } = readElfDebugIdentity(original);
  return identity?.source === 'GNU debug link'
    ? !!debugLink && debugLink.name === identity.expectedName
    : !!buildId && buildId === identity?.buildId;
}

// project files come from other people, so nothing in them is taken as given.
export function checkWorkspace(value: any, original: FileBytes): Workspace {
  const { notes, tags, searches, bookmarks, debug, log, text: layout } = value ?? {};
  const list = (rows: unknown, check: (row: any) => boolean) => optional(rows, (items) => Array.isArray(items) && items.every(check));
  if (!optional(notes, (value) => typeof value === 'string' && value.length <= notesLimit) || !list(tags, text) ||
      !list(bookmarks, (mark) => text(mark?.name) && address64(mark.address) !== null) ||
      !list(searches, (item) => text(item?.name) && validQuery(item.query)) ||
      !list(log, (entry) => Number.isSafeInteger(entry?.at) && text(entry.text)) ||
      !optional(debug, (records) => validDebug(records, original)) || !optional(layout, (value) => isLayout(value, original.size))) throw invalid();
  return { notes, tags, searches, bookmarks, debug, log: log && trimLog(log), text: layout };
}
