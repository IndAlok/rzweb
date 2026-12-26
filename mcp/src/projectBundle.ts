import { checkFileSize, FileBytes, joinBytes, wholeFileBytes } from './fileBytes.js';
import { endingOf, projectName, shownName } from './names.js';
import { sha256 } from './sha256.js';
import { ToolError } from './toolError.js';
import { checkOpenedWith, type OpenedWith } from './startOptions.js';
import { validateTarget, type RawTarget } from './target.js';

// a project file. a `.rzdb` of rizin names its file only by path, so this one brings the bytes with it.
// all numbers are little-endian:
//   magic    "RZWEBPRJ"  (8 bytes)
//   version  u8
//   nameLen  u32  + name  (utf-8)
//   binLen   u32  + bytes of the file
//   rzdbLen  u32  + bytes of the .rzdb
//
// decodeProjectBundle returns null for anything else, such as a bare `.rzdb`.

export const MAGIC = 'RZWEBPRJ';
// what is in memory at once: a project with its file, or everything but the file of a large one.
export const projectLimit = 3 * wholeFileBytes;
export const inMiB = (size: number) => Math.ceil(size / 2 ** 20) + ' MiB';
function checkBinarySize(size: number) {
  checkFileSize(size);
  if (size > wholeFileBytes) throw new ToolError('too-large', `A project file of this version can hold a file of up to ${inMiB(wholeFileBytes)}.`);
}
const MAGIC_LEN = 8;
const VERSION = 1; // legacy layout
const HEADER_MIN = MAGIC_LEN + 1 + 4; // magic + version + first length field

export type ProjectFormat = 'bundle' | 'without-file' | 'legacy' | 'raw' | 'raw-0.9';

export interface ProjectBundle {
  name: string;
  // the file as it is now. a large one is not read: the project file ends with the one that was opened, or the library has it.
  binary?: Uint8Array;
  // of a project that was read from a blob.
  original?: Blob;
  rzdb: Uint8Array;
  metadata?: ProjectMetadata;
  // read with decodeExtras.
  extras?: Uint8Array;
}

export function u32(value: number) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value, true);
  return bytes;
}

function legacyParts(name: string, binary: Uint8Array, rzdb: Uint8Array) {
  const label = new TextEncoder().encode(name);
  if (!label.length || label.length > 4096 || !binary.length || !rzdb.length)
    throw new Error('A project requires a valid name, binary and Rizin database.');
  return [new TextEncoder().encode(MAGIC), Uint8Array.of(VERSION),
    u32(label.length), label, u32(binary.length), binary, u32(rzdb.length), rzdb];
}

export function encodeProjectBundle(name: string, binary: Uint8Array, rzdb: Uint8Array): Uint8Array {
  return joinBytes(legacyParts(name, binary, rzdb));
}

export function decodeProjectBundle(data: Uint8Array): ProjectBundle & { binary: Uint8Array } | null {
  if (!data || data.byteLength < HEADER_MIN) {
    return null;
  }

  const decoder = new TextDecoder("utf-8", { fatal: true });
  if (!isProjectBundle(data)) {
    return null;
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let offset = MAGIC_LEN;

  try {
    if (view.getUint8(offset) !== VERSION) {
      return null;
    }
    offset += 1;

    const nameLen = view.getUint32(offset, true);
    offset += 4;
    if (!nameLen || nameLen > 4096 || offset + nameLen > data.byteLength) {
      return null;
    }
    const name = projectName(decoder.decode(data.subarray(offset, offset + nameLen)));
    offset += nameLen;

    if (offset + 4 > data.byteLength) {
      return null;
    }
    const binLen = view.getUint32(offset, true);
    offset += 4;
    if (!binLen || offset + binLen > data.byteLength) {
      return null;
    }
    const binary = data.subarray(offset, offset + binLen);
    offset += binLen;

    if (offset + 4 > data.byteLength) {
      return null;
    }
    const rzdbLen = view.getUint32(offset, true);
    offset += 4;
    if (!rzdbLen || offset + rzdbLen !== data.byteLength) {
      return null;
    }
    const rzdb = data.slice(offset, offset + rzdbLen);

    return { name, binary: binary.slice(), rzdb };
  } catch {
    return null;
  }
}

// looks only at the first bytes, for code that has to choose before it decodes.
const nativeStart = /^type=rizin rz-db project\r?$/m;

// why a file is no project, from its first bytes. nothing for one that rizin saved.
export function notProject(name: string, start: Uint8Array) {
  if (nativeStart.test(new TextDecoder().decode(start.subarray(0, 256)))) return undefined;
  return new ToolError('invalid-bundle', start.length ? `${name} is no project. Choose a .rzwebprj file, or a .rzdb file that Rizin saved. A program or another file is opened, not imported.`
    : `${name} is empty. It may not have been copied or downloaded completely.`);
}

export function isProjectBundle(data: Uint8Array): boolean {
  if (!data || data.byteLength < MAGIC_LEN) {
    return false;
  }
  return new TextDecoder().decode(data.subarray(0, MAGIC_LEN)) === MAGIC;
}

// what a project was copied from, opened out of or imported from.
export interface ProjectOrigin {
  kind: 'fork' | 'member' | 'import';
  name: string;
  hash?: string;
  // the way to a member through the files that contain it.
  path?: string[];
}

// a project file has room for one kilobyte of it. the end says most.
export function originPath(names: string[]) {
  const kept: string[] = [];
  let left = 1024;
  for (const name of [...names].reverse()) {
    const bytes = new TextEncoder().encode(name);
    if (bytes.length > left) {
      kept.unshift('\u2026' + new TextDecoder().decode(bytes.subarray(bytes.length - left)).replace(/^\ufffd+/, ''));
      break;
    }
    kept.unshift(name);
    left -= bytes.length;
  }
  return kept;
}

export function checkOrigin(value: unknown): ProjectOrigin | undefined {
  if (value === undefined) return undefined;
  const { kind, name, hash, path } = (value ?? {}) as ProjectOrigin;
  if (!['fork', 'member', 'import'].includes(kind) || typeof name !== 'string' ||
      (hash !== undefined && !/^[a-f0-9]{64}$/.test(hash)) ||
      (path !== undefined && !(Array.isArray(path) && path.length < 9 && path.every(step => typeof step === 'string')))) throw new Error('Invalid project origin.');
  return { kind, name: projectName(name), hash, path: path && originPath(path.map(shownName)) };
}

// for programName.
export function checkEnding(value: unknown): string | undefined {
  if (value !== undefined && value !== '' && endingOf(String(value)) !== value) throw new Error('Invalid ending of a project.');
  return value as string | undefined;
}

export interface ProjectMetadata {
  origin?: ProjectOrigin;
  ending?: string;
  target?: RawTarget;
  options?: OpenedWith;
  runtime: string;
  runtimeKey?: string;
  originalHash?: string;
  // the original of a file that was already edited when it was imported without it.
  editedFrom?: string;
  workingHash?: string;
  databaseHash?: string;
  // of a file that was left out.
  fileSize?: number;
  analysisKey?: string;
  achievedDepth: number;
  // what was chosen for the project. 0 is no analysis.
  analysisDepth?: number;
}

export const isDepth = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 3;

// v2: magic, version, u32 length and json provenance, the complete v1 file, sha-256 of everything before.
// v3 puts u32 length and the workspace data of projectExtras.ts in front of the v1 file.
// v4 is like v3, maybe without workspace data, but its v1 file has a zero byte in place of the binary.
// v5 is for files above 100 mib: magic, version, u32 length and a v4 file with the changed blocks, then the file that was opened.
const checksumSize = 32;
const metadataLimit = 1 << 20;
const LARGE = 5;

function checkMetadata(value: ProjectMetadata) {
  for (const field of ['originalHash', 'editedFrom', 'workingHash', 'databaseHash'] as const) {
    const valid = field === 'workingHash' ? /^(changed-blocks:)?[a-f0-9]{64}$/ : /^[a-f0-9]{64}$/;
    if (value?.[field] !== undefined && !valid.test(value[field])) throw new Error('Invalid project hash.');
  }
  if (value?.runtimeKey !== undefined && !/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(value.runtimeKey))
    throw new Error('Invalid project runtime identity.');
  if (value?.analysisKey !== undefined && !/^[a-f0-9]{64}$/.test(value.analysisKey)) throw new Error('Invalid analysis key.');
  if (value?.target !== undefined) validateTarget(value.target);
  checkOpenedWith(value?.options);
  checkEnding(value?.ending);
  checkOrigin(value?.origin);
  if (!value || typeof value.runtime !== 'string' || !value.runtime.length ||
      !isDepth(value.achievedDepth) || (value.analysisDepth !== undefined && !isDepth(value.analysisDepth))) {
    throw new Error('Invalid project metadata.');
  }
}

async function checksum(bytes: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}

async function seal(version: number, name: string, binary: Uint8Array, rzdb: Uint8Array, metadata: ProjectMetadata, extras: Uint8Array = new Uint8Array()) {
  checkMetadata(metadata);
  const record = new TextEncoder().encode(JSON.stringify(metadata));
  if (record.length > metadataLimit) throw new Error('Project metadata is too large.');
  const output = joinBytes([
    new TextEncoder().encode(MAGIC), Uint8Array.of(version), u32(record.length), record,
    ...(version > 2 ? [u32(extras.length), extras] : []), ...legacyParts(name, binary, rzdb), new Uint8Array(checksumSize),
  ]);
  output.set(await checksum(output.subarray(0, -checksumSize)), output.length - checksumSize);
  return output;
}

const needsFile = () => new ToolError('unsupported',
  'This project has changed bytes, which are only complete with its file. Undo the changes or export it with the file.');

// knownHash is the digest of binary, when it was counted before. the one in metadata may be of an older state.
export async function writeProject(
  name: string, binary: Uint8Array, rzdb: Uint8Array, metadata: ProjectMetadata, extras?: Uint8Array, withFile = true, knownHash?: string,
) {
  if (metadata.target) validateTarget(metadata.target, binary.length);
  checkBinarySize(binary.length);
  const [workingHash, databaseHash] = await Promise.all([knownHash ?? sha256(binary), sha256(rzdb)]);
  if (!withFile && metadata.originalHash !== workingHash) throw needsFile();
  return seal(!withFile ? 4 : extras ? 3 : 2, name, withFile ? binary : new Uint8Array(1), rzdb,
    { ...metadata, workingHash, databaseHash, ...(!withFile && { fileSize: binary.length }) }, extras);
}

// what comes before a large file in its project, or the whole project without the file.
export async function writeLargeProject(name: string, rzdb: Uint8Array, metadata: ProjectMetadata, extras?: Uint8Array, withFile = true) {
  if (!withFile && metadata.originalHash !== metadata.workingHash) throw needsFile();
  const project = await seal(4, name, new Uint8Array(1), rzdb, { ...metadata, databaseHash: await sha256(rzdb) }, extras);
  return withFile ? joinBytes([new TextEncoder().encode(MAGIC), Uint8Array.of(LARGE), u32(project.length), project]) : project;
}

const incomplete = () => new ToolError('invalid-project', 'This project file is incomplete. Copy or download it again.');

export const projectDamaged = (reason: string) => new ToolError('import-failed', 'This project file was cut off or changed. Copy or download it again, or export the project again from an older snapshot. ' + reason);

// for everything that is read out of a project file from outside.
export async function takeApart<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    // one with a code says itself what to do, and a file that cannot be read is not damaged.
    if (error instanceof ToolError || !(error instanceof RangeError) && (error as Error).name !== 'Error') throw error;
    throw projectDamaged((error as Error).message);
  }
}

type FindFile = (hash: string) => Promise<Uint8Array | { size: number } | undefined>;

// findFile looks for a file by its sha-256, for a project that was exported without it. of a large one it only gives the size.
export const readProject = (file: Uint8Array | FileBytes | Blob, findFile?: FindFile) => takeApart(() => readParts(file, findFile));

async function readParts(file: Uint8Array | FileBytes | Blob, findFile?: FindFile): Promise<ProjectBundle | null> {
  const size = file instanceof Uint8Array ? file.length : file.size;
  const part = async (start: number, end: number) => file instanceof Uint8Array ? file.subarray(start, end)
    : file instanceof FileBytes ? file.slice(start, end) : new Uint8Array(await file.slice(start, end).arrayBuffer());
  const start = await part(0, HEADER_MIN);
  if (!isProjectBundle(start)) return null;
  const version = start[MAGIC_LEN];
  if (version > LARGE) throw new ToolError('import-failed', 'This project was saved by a newer version of RzWeb.');
  if (version !== LARGE) {
    if (size > projectLimit) throw new ToolError('too-large', `A project file of this version can have up to ${inMiB(projectLimit)}.`);
    return readSmall(await part(0, size), findFile);
  }
  const end = start.length < HEADER_MIN ? Infinity : HEADER_MIN + new DataView(start.buffer, start.byteOffset).getUint32(MAGIC_LEN + 1, true);
  if (end > size) throw incomplete();
  if (end > projectLimit) throw new ToolError('too-large', `The analysis in this project file has ${inMiB(end)}. It can have up to ${inMiB(projectLimit)}.`);
  const project = await readSealed(await part(HEADER_MIN, end));
  if (project.version !== 4) throw new Error('Invalid project version.');
  const { name, rzdb, metadata, extras } = project;
  checkLarge(metadata);
  if (metadata.fileSize !== size - end) throw incomplete();
  return { name, rzdb, metadata, extras, original: file instanceof Blob ? file.slice(end) : undefined };
}

function checkLarge({ originalHash, workingHash, fileSize }: ProjectMetadata) {
  if (!originalHash || !Number.isSafeInteger(fileSize) || (workingHash !== originalHash && !workingHash?.startsWith('changed-blocks:')))
    throw new Error('Invalid project metadata.');
}

export async function readSealed(data: Uint8Array) {
  const version = data[MAGIC_LEN];
  if (!isProjectBundle(data) || version < 2 || version > 4) throw new Error('Invalid project version.');
  if (data.length < HEADER_MIN + checksumSize) throw new Error('Incomplete project header.');
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const length = view.getUint32(MAGIC_LEN + 1, true);
  const end = data.length - checksumSize;
  let body = HEADER_MIN + length;
  if (length > metadataLimit || body >= end) throw new Error('Invalid project metadata size.');
  const expected = data.subarray(-checksumSize);
  const digest = await checksum(data.subarray(0, -checksumSize));
  if (expected.some((v, i) => v !== digest[i])) throw new Error('Project checksum mismatch.');
  let metadata: ProjectMetadata;
  try {
    metadata = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(HEADER_MIN, HEADER_MIN + length)));
  } catch {
    throw new Error('Invalid project metadata.');
  }
  checkMetadata(metadata);
  metadata.origin = checkOrigin(metadata.origin);
  let extras: Uint8Array | undefined;
  if (version >= 3) {
    const size = body + 4 <= end ? view.getUint32(body, true) : 0;
    if ((!size && version === 3) || body + 4 + size >= end) throw new Error('Invalid workspace data size.');
    if (size) extras = data.slice(body + 4, body + 4 + size);
    body += 4 + size;
  }
  const bundle = decodeProjectBundle(data.subarray(body, end));
  if (!bundle) throw new Error('Invalid project contents.');
  if (metadata.databaseHash && await sha256(bundle.rzdb) !== metadata.databaseHash) throw new Error('Project payload hashes differ.');
  return { ...bundle, version, metadata, extras };
}

async function readSmall(data: Uint8Array, findFile?: FindFile): Promise<ProjectBundle> {
  if (data[MAGIC_LEN] === VERSION) {
    const legacy = decodeProjectBundle(data);
    if (!legacy) throw new Error('Invalid legacy project.');
    checkBinarySize(legacy.binary.length);
    return legacy;
  }
  const { version, ...bundle } = await readSealed(data);
  const { metadata } = bundle;
  if (version === 4) {
    const { workingHash: hash, fileSize = 0 } = metadata;
    const file = hash && await findFile?.(hash);
    if (!file) {
      throw new ToolError('file-unavailable', 'This project was exported without its file. Open ' + bundle.name + ' first and import the project again. The file has '
        + fileSize.toLocaleString('en-US') + ' bytes and the SHA-256 ' + hash + '.');
    }
    if (!(file instanceof Uint8Array)) {
      checkLarge(metadata);
      if (file.size !== fileSize) throw new Error('Project payload hashes differ.');
      return { ...bundle, binary: undefined };
    }
    bundle.binary = file;
  }
  checkBinarySize(bundle.binary.length);
  if ((metadata.workingHash || metadata.databaseHash) && (!metadata.databaseHash || await sha256(bundle.binary) !== metadata.workingHash))
    throw new Error('Project payload hashes differ.');
  if (metadata.target) validateTarget(metadata.target, bundle.binary.length);
  return bundle;
}
