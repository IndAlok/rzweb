import { readRecord } from './analysisRecord.js';
import { trimLog, type LogEntry } from './changeLog.js';
import type { EditSnapshot } from './editHistory.js';
import { isLayout, type TextLayout } from './containers/hexText.js';
import { wantedDebug } from './debugMatch.js';
import type { CompanionRecords } from './elfCompanion.js';
import { checkFileSize, FileBytes } from './fileBytes.js';
import { address64, addressValue } from './location.js';
import { joinBytes, maxBinaryBytes, u32, type ProjectBundle } from './projectBundle.js';
import { sha256 } from './sha256.js';
import { ToolError } from './toolError.js';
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

export interface AttachedBytes {
  hash: string;
  data: Uint8Array;
}

export interface ProjectExtras extends Workspace {
  original?: FileBytes;
  edits?: EditSnapshot;
  // of the files that the project lists.
  attached?: AttachedBytes[];
}

const PAGE = 1024;
const invalid = () => new Error('The project file has invalid workspace data.');

const bytesOf = ({ buffer, byteOffset, byteLength }: Uint32Array) => new Uint8Array(buffer, byteOffset, byteLength);

export function attachedTooLarge(size: number) {
  const inMiB = (bytes: number) => Math.ceil(bytes / 2 ** 20) + ' MiB';
  return new ToolError('too-large', `The attached files have ${inMiB(size)} together. A project file can hold ${inMiB(maxBinaryBytes)} of them.`);
}

// u32 length, json, then the bytes it describes: the original (complete, or only the pages that differ
// from the current image), the two sides of each edit and the attached files.
export function encodeExtras({ original, edits, attached = [], ...workspace }: Omit<ProjectExtras, 'original'> & { original?: FileBytes | StoredImage }, image: FileBytes) {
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
  const attachedBytes = attached.reduce((sum, { data }) => sum + data.length, 0);
  if (attachedBytes > maxBinaryBytes) throw attachedTooLarge(attachedBytes);
  if (attached.length) {
    header.attached = attached.map(({ hash, data }) => [hash, data.length]);
    bytes.push(...attached.map(({ data }) => data));
  }
  if (!Object.keys(header).length) return undefined;
  const record = new TextEncoder().encode(JSON.stringify(header));
  return joinBytes([u32(record.length), record, ...bytes]);
}

// the original shares what it can with the file that belongs to the extras.
export async function decodeExtras(
  { extras, metadata, rzdb }: Pick<ProjectBundle, 'extras' | 'metadata'> & Partial<Pick<ProjectBundle, 'rzdb'>>, file: FileBytes,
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
  const { original: image, edits: journal, attached: files, ...rest } = header ?? {};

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
  let attached: AttachedBytes[] | undefined;
  if (files) {
    if (!rzdb || !Array.isArray(files) || !files.every(Array.isArray)) throw invalid();
    const listed = new Set(readRecord(rzdb).files.map(({ sha256 }) => sha256));
    attached = [];
    for (const [hash, size] of files) {
      const data = take(size);
      // each once, and none that the project does not know.
      if (!listed.delete(hash)) throw invalid();
      if (await sha256(data) !== hash) throw new Error('An attached file in the project does not match its hash.');
      attached.push({ hash, data });
    }
  }
  if (at !== extras.length) throw invalid();
  return { ...checkWorkspace(rest, original ?? file), original, edits, attached };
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
  const { schema, role, sha256, size, addedAt, reports, fileName, identity } = debug;
  if (schema > 2) throw new Error('This project was saved by a newer version of RzWeb.');
  // the first records did not describe the file.
  if (schema !== undefined && !(schema === 2 && role === 'debug' && /^[a-f0-9]{64}$/.test(sha256) && [size, addedAt].every(Number.isSafeInteger) && size > 0))
    return false;
  if (!text(fileName) || !['ixfj', 'ixj', 'isj'].every((name) => Array.isArray(reports?.[name]) && reports[name].length <= 100000))
    return false;
  const { id, name } = wantedDebug(original);
  return identity?.source === 'GNU debug link' ? !!name && name === identity.expectedName : !!id && id === identity?.buildId;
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
