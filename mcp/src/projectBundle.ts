import { projectName, shownName } from './names.js';
import { ToolError } from './toolError.js';
import { validateTarget, type RawTarget } from './target.js';

// Self-contained RzWeb project bundle. A Rizin `.rzdb` only references the
// binary's path, not its bytes, so a bare `.rzdb` cannot be reopened cold in
// the browser. We wrap the binary with the rzdb so loading a saved project is a
// single cold action.
//
// Layout (all integers little-endian):
//   magic    "RZWEBPRJ"  (8 bytes)
//   version  u8
//   nameLen  u32  + name  (UTF-8)
//   binLen   u32  + binary bytes
//   rzdbLen  u32  + rzdb bytes
//
// decodeProjectBundle returns null for anything that isn't a bundle (e.g. a raw
// Rizin `.rzdb`), so callers can fall back to the legacy path.

export const MAGIC = 'RZWEBPRJ';
export const maxBinaryBytes = 100 * 1024 * 1024;
export function checkBinarySize(size: number) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new ToolError('open-failed', 'An empty file cannot be opened.');
  if (size > maxBinaryBytes) throw new ToolError('too-large', 'Maximum binary size is 100 MiB.');
}
const MAGIC_LEN = 8;
const VERSION = 1; // legacy layout
const HEADER_MIN = MAGIC_LEN + 1 + 4; // magic + version + first length field

export type ProjectFormat = 'bundle' | 'without-file' | 'legacy' | 'raw';

export interface ProjectBundle {
  name: string;
  binary: Uint8Array;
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

export function joinBytes(parts: Uint8Array[]) {
  const output = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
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

export function decodeProjectBundle(data: Uint8Array): ProjectBundle | null {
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

// True when the bytes look like one of our bundles. Cheap magic-only check used
// by UI code that just needs to branch before doing the full decode.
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

export interface ProjectMetadata {
  origin?: ProjectOrigin;
  target?: RawTarget;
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
const checksumSize = 32;
const metadataLimit = 1 << 20;

function checkMetadata(value: ProjectMetadata) {
  for (const field of ['originalHash', 'editedFrom', 'workingHash', 'databaseHash'] as const) {
    if (value?.[field] !== undefined && !/^[a-f0-9]{64}$/.test(value[field])) throw new Error('Invalid project hash.');
  }
  if (value?.runtimeKey !== undefined && !/^[a-f0-9]{64}:[a-f0-9]{64}$/.test(value.runtimeKey))
    throw new Error('Invalid project runtime identity.');
  if (value?.analysisKey !== undefined && !/^[a-f0-9]{64}$/.test(value.analysisKey)) throw new Error('Invalid analysis key.');
  if (value?.target !== undefined) validateTarget(value.target);
  checkOrigin(value?.origin);
  if (!value || typeof value.runtime !== 'string' || !value.runtime.length ||
      !isDepth(value.achievedDepth) || (value.analysisDepth !== undefined && !isDepth(value.analysisDepth))) {
    throw new Error('Invalid project metadata.');
  }
}

async function checksum(bytes: Uint8Array) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
}

async function payloadHashes(binary: Uint8Array, rzdb: Uint8Array) {
  const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const [image, database] = await Promise.all([checksum(binary), checksum(rzdb)]);
  return { workingHash: hex(image), databaseHash: hex(database) };
}

export async function writeProject(
  name: string, binary: Uint8Array, rzdb: Uint8Array, metadata: ProjectMetadata, extras?: Uint8Array, withFile = true,
) {
  checkMetadata(metadata);
  if (metadata.target) validateTarget(metadata.target, binary.length);
  checkBinarySize(binary.length);
  const hashes = await payloadHashes(binary, rzdb);
  if (!withFile && metadata.originalHash !== hashes.workingHash) {
    throw new ToolError('unsupported', 'This project has changed bytes, which are only complete with its file. Undo the changes or export it with the file.');
  }
  const record = new TextEncoder().encode(JSON.stringify({ ...metadata, ...hashes, ...(!withFile && { fileSize: binary.length }) }));
  if (record.length > metadataLimit) throw new Error('Project metadata is too large.');
  const output = joinBytes([
    new TextEncoder().encode(MAGIC), Uint8Array.of(!withFile ? 4 : extras ? 3 : 2), u32(record.length), record,
    ...(extras ? [u32(extras.length), extras] : withFile ? [] : [u32(0)]),
    ...legacyParts(name, withFile ? binary : new Uint8Array(1), rzdb), new Uint8Array(checksumSize),
  ]);
  output.set(await checksum(output.subarray(0, -checksumSize)), output.length - checksumSize);
  return output;
}

// findFile looks for a file by its sha-256, for a project that was exported without it.
export async function readProject(data: Uint8Array, findFile?: (hash: string) => Promise<Uint8Array | undefined>): Promise<ProjectBundle | null> {
  if (!isProjectBundle(data)) return null;
  if (data[MAGIC_LEN] === VERSION) {
    const legacy = decodeProjectBundle(data);
    if (!legacy) throw new Error('Invalid legacy project.');
    checkBinarySize(legacy.binary.length);
    return legacy;
  }
  const version = data[MAGIC_LEN];
  if (version > 4) throw new Error('This project was saved by a newer version of RzWeb.');
  if (version < 2) throw new Error('Invalid project version.');
  if (data.length < HEADER_MIN + checksumSize) throw new Error('Incomplete project header.');
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const length = view.getUint32(MAGIC_LEN + 1, true);
  const end = data.length - checksumSize;
  let body = HEADER_MIN + length;
  if (length > metadataLimit || body >= end) throw new Error('Invalid project metadata size.');
  const expected = data.subarray(-checksumSize);
  const digest = await checksum(data.subarray(0, -checksumSize));
  if (expected.some((v, i) => v !== digest[i])) throw new Error('Project checksum mismatch.');
  const metadata = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(HEADER_MIN, HEADER_MIN + length)));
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
  if (version === 4) {
    const { workingHash: hash, fileSize = 0 } = metadata as ProjectMetadata;
    const file = hash && await findFile?.(hash);
    if (!file) {
      throw new ToolError('file-unavailable', 'This project was exported without its file. Open ' + bundle.name + ' first and import the project again. The file has '
        + fileSize.toLocaleString('en-US') + ' bytes and the SHA-256 ' + hash + '.');
    }
    bundle.binary = file;
  }
  checkBinarySize(bundle.binary.length);
  if (metadata.workingHash || metadata.databaseHash) {
    const hashes = await payloadHashes(bundle.binary, bundle.rzdb);
    if (metadata.workingHash !== hashes.workingHash || metadata.databaseHash !== hashes.databaseHash)
      throw new Error('Project payload hashes differ.');
  }
  if (metadata.target) validateTarget(metadata.target, bundle.binary.length);
  return { ...bundle, metadata, extras };
}
