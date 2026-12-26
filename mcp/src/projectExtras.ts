import { readRecord } from './analysisRecord.js';
import { nativeComment } from './annotation.js';
import { isEntry, trimLog, type LogEntry } from './changeLog.js';
import type { EditSnapshot } from './editHistory.js';
import { isLayout, type TextLayout } from './containers/hexText.js';
import { wantedDebug } from './debugMatch.js';
import { soundReports, type CompanionRecords } from './elfCompanion.js';
import { checkFileSize, FileBytes, joinBytes, wholeFileBytes } from './fileBytes.js';
import { address64, addressValue } from './location.js';
import { readSealed, u32, writeLargeProject, writeProject, type ProjectBundle, type ProjectMetadata } from './projectBundle.js';
import { readSection } from './revision.js';
import { imageHash, isLarge, packImage, unpackImage, type BlockDelta, type StoredImage } from './revisionImage.js';
import { sha256 } from './sha256.js';
import { validateTarget } from './target.js';
import { ToolError } from './toolError.js';
import { textEncodings } from './fileSearch.js';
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
  // the file that was opened, for a project that holds the changed one. a project of a large file has it the other way round.
  original?: FileBytes;
  image?: FileBytes;
  edits?: EditSnapshot;
  // of the files that the project lists.
  attached?: AttachedBytes[];
}

const PAGE = 1024;
const invalid = () => new Error('The project file has invalid workspace data.');

const bytesOf = ({ buffer, byteOffset, byteLength }: Uint32Array) => new Uint8Array(buffer, byteOffset, byteLength);

export function attachedTooLarge(size: number) {
  const inMiB = (bytes: number) => Math.ceil(bytes / 2 ** 20) + ' MiB';
  return new ToolError('too-large', `The attached files have ${inMiB(size)} together. A project file can hold ${inMiB(wholeFileBytes)} of them.`);
}

interface PackedExtras extends Omit<ProjectExtras, 'original' | 'image'> {
  original?: FileBytes | StoredImage;
  // the changes to a large file.
  image?: BlockDelta;
}

// u32 length, json, then the bytes it describes: the original (complete, or only the pages that differ
// from the current image) or the changes to it, the two sides of each edit and the attached files.
export function encodeExtras({ original, image: changes, edits, attached = [], ...workspace }: PackedExtras, image: FileBytes) {
  const header: Record<string, unknown> = {};
  const bytes: Uint8Array[] = [];
  const addBlocks = ({ size, kept, pages, blocks, bytes: content }: BlockDelta) => {
    bytes.push(bytesOf(pages), bytesOf(blocks), content);
    return { size, kept, blocks: pages.length, bytes: content.length };
  };
  for (const [name, value] of Object.entries(workspace)) {
    if (value && !(Array.isArray(value) && !value.length)) header[name] = value;
  }
  const packed = original instanceof FileBytes ? packImage('', image, original) : original;
  if (packed instanceof Uint8Array) {
    header.original = { size: packed.length };
    bytes.push(packed);
  } else if (packed?.format === 'pages-v2') {
    header.original = addBlocks(packed);
  } else if (packed) {
    header.original = { size: image.size, pages: Array.from(packed.pages) };
    bytes.push(packed.bytes);
  }
  if (changes) header.image = addBlocks(changes);
  if (edits?.edits.length) {
    const spans = edits.edits.map(({ offset, before, after }) => [offset, before.length, after.length]);
    header.edits = { index: edits.index, spans };
    for (const { before, after } of edits.edits) bytes.push(before, after);
  }
  const attachedBytes = attached.reduce((sum, { data }) => sum + data.length, 0);
  if (attachedBytes > wholeFileBytes) throw attachedTooLarge(attachedBytes);
  if (attached.length) {
    header.attached = attached.map(({ hash, data }) => [hash, data.length]);
    bytes.push(...attached.map(({ data }) => data));
  }
  if (!Object.keys(header).length) return undefined;
  const record = new TextEncoder().encode(JSON.stringify(header));
  return joinBytes([u32(record.length), record, ...bytes]);
}

const changed = (metadata?: ProjectMetadata) => !!metadata?.workingHash?.startsWith('changed-blocks:');

function readHeader(extras: Uint8Array) {
  try {
    const end = 4 + new DataView(extras.buffer, extras.byteOffset, extras.length).getUint32(0, true);
    if (end > extras.length) throw invalid();
    return { end, header: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(extras.subarray(4, end))) ?? {} };
  } catch {
    throw invalid();
  }
}

// what is known without the file.
export function readMarks(extras?: Uint8Array): Pick<Workspace, 'tags' | 'bookmarks' | 'searches'> {
  if (!extras) return {};
  const { tags, bookmarks, searches } = readHeader(extras).header;
  return checkWorkspace({ tags, bookmarks, searches }, FileBytes.of(new Uint8Array()));
}

// what a project without its file tells about itself.
export async function previewProject(data: Uint8Array) {
  const { version, name, rzdb, metadata, extras } = await readSealed(data);
  const { workingHash: hash, fileSize: size } = metadata;
  if (version !== 4 || !hash || size === undefined) throw new Error('This is not a project without its file.');
  const { notes, bookmarks } = extras ? readHeader(extras).header : {};
  if (!optional(notes, value => typeof value === 'string' && value.length <= notesLimit) || !optional(bookmarks, Array.isArray)) throw invalid();
  const rows = (section: string) => (readSection(rzdb, section) ?? '').split('\n').filter(line => /^0x[0-9a-f]+=/.test(line));
  const comments = rows('/core/analysis/meta').flatMap(line => {
    try {
      return JSON.parse(line.slice(line.indexOf('=') + 1)) as ({ type?: unknown; str?: string } | null)[];
    } catch {
      throw invalid();
    }
  }).filter(row => row?.type === 'C' && !nativeComment.test(row.str ?? '')).length;
  return {
    name, hash, size, comments, functions: rows('/core/analysis/functions').length, depth: metadata.achievedDepth,
    notes: notes as string | undefined, bookmarks: (bookmarks?.length ?? 0) as number,
  };
}

// the file is the one that the project holds. what comes back shares its bytes.
export async function decodeExtras(
  { extras, metadata, rzdb }: Pick<ProjectBundle, 'extras' | 'metadata'> & Partial<Pick<ProjectBundle, 'rzdb'>>, file: FileBytes,
): Promise<ProjectExtras> {
  if (!extras && changed(metadata)) throw invalid();
  if (!extras) return {};
  const { end, header } = readHeader(extras);
  let at = end;
  const take = (size: unknown) => {
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0 || at + size > extras.length) throw invalid();
    at += size;
    return extras.slice(at - size, at);
  };
  const { original: first, image: changes, edits: journal, attached: files, ...rest } = header;

  const takeBlocks = (artifactHash: string, { size, kept, blocks: count, bytes }: any): BlockDelta => {
    const [pages, blocks] = [take(4 * count), take(4 * count)].map(({ buffer }) => new Uint32Array(buffer));
    return { format: 'pages-v2', artifactHash, size, kept, pages, blocks, bytes: take(bytes) };
  };
  let original: FileBytes | undefined;
  if (first) {
    const artifactHash = metadata?.workingHash ?? '';
    let stored: StoredImage;
    if (first.pages) {
      if (first.size !== file.size || !Array.isArray(first.pages)) throw invalid();
      const size = first.pages.reduce((sum: number, start: number) => sum + Math.min(PAGE, first.size - start), 0);
      stored = { format: 'pages-v1', artifactHash, pages: Uint32Array.from(first.pages), bytes: take(size) };
    } else if (first.kept !== undefined) stored = takeBlocks(artifactHash, first);
    else stored = take(first.size);
    original = unpackImage(stored, file);
    checkFileSize(original.size);
    if (await imageHash(artifactHash, stored, original) !== metadata?.originalHash) throw new Error('The original file in the project does not match its hash.');
  }
  let image: FileBytes | undefined;
  if (!changes !== !changed(metadata)) throw invalid();
  if (changes) {
    const stored = takeBlocks(metadata!.originalHash!, changes);
    image = unpackImage(stored, file);
    checkFileSize(image.size);
    if (await imageHash(stored.artifactHash, stored) !== metadata!.workingHash) throw new Error('The changed bytes in the project do not match their hash.');
    if (metadata!.target) validateTarget(metadata!.target, image.size);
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
  return { ...checkWorkspace(rest, original ?? file), original, image, edits, attached };
}

export interface ProjectParts {
  name: string;
  rzdb: Uint8Array;
  // the file that was opened, and as it is now.
  original: FileBytes;
  image: FileBytes;
  // the image as a revision stores it. without it the changed bytes are compared once more.
  stored?: StoredImage;
  metadata: ProjectMetadata & { originalHash: string };
  extras: Omit<ProjectExtras, 'original' | 'image'>;
}

// what a project file is made of, in order. a large file is its last part as it was opened, and nothing of it is read here.
export async function packProject({ name, rzdb, original, image, stored, metadata, extras }: ProjectParts, withFile = true): Promise<(Uint8Array | FileBytes)[]> {
  // the undo list needs the file.
  const { edits, ...rest } = extras;
  const kept = withFile ? { ...rest, edits } : rest;
  if (!isLarge(original, image)) {
    const knownHash = image === original ? metadata.originalHash : undefined;
    return [await writeProject(name, image.whole(), rzdb, metadata, encodeExtras({ ...kept, original }, image), withFile, knownHash)];
  }
  const changes = (stored ?? packImage(metadata.originalHash, original, image)) as BlockDelta | undefined;
  const head = await writeLargeProject(name, rzdb, {
    ...metadata, workingHash: await imageHash(metadata.originalHash, changes), fileSize: original.size,
  }, encodeExtras({ ...kept, image: changes }, original), withFile);
  return withFile ? [head, original] : [head];
}

const text = (value: unknown) => typeof value === 'string';
const optional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const flag = (value: unknown) => optional(value, (item) => typeof item === 'boolean');
const position = (value: unknown) => optional(value, (item) => addressValue(item) !== null);
const oneOf = (...allowed: unknown[]) => (value: unknown) => allowed.includes(value);

export function validQuery(query: any) {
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
  if (!text(fileName) || !soundReports(reports)) return false;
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
      !list(log, isEntry) ||
      !optional(debug, (records) => validDebug(records, original)) || !optional(layout, (value) => isLayout(value, original.size))) throw invalid();
  return { notes, tags, searches, bookmarks, debug, log: log && trimLog(log), text: layout };
}
