import { EditHistory } from '../../../mcp/src/editHistory';
import { BLOCK, fileGone, sameBytes } from '../../../mcp/src/fileBytes';
import { checkWorkspace, decodeExtras } from '../../../mcp/src/projectExtras';
import { packImage } from '../../../mcp/src/revisionImage';
import { Sha256 } from '../../../mcp/src/sha256';
import { ToolError, type ErrorCode } from '../../../mcp/src/toolError';
import { hold } from './jobLock';
import { openBytes } from './blobSource';
import { computeFileHash, getArtifact, listContexts, partLock, removeStrayParts, storePart, type StoredFile } from './contextStore';
import { takeApart, type ProjectBundle } from './projectBundle';

const PART = 32 * 2 ** 20;

async function readParts(file: File, onProgress: (done: number) => void, keep?: (index: number, part: Blob) => Promise<void>) {
  const hash = new Sha256();
  const read = (at: number) => file.slice(at, at + PART).arrayBuffer().then((data) => new Uint8Array(data), () => null);
  let ahead = read(0);
  for (let at = 0; at < file.size; at += PART) {
    const bytes = await ahead;
    const size = Math.min(PART, file.size - at);
    if (bytes?.length !== size) throw fileGone(file.name);
    // the browser reads the next part and stores this one while the hash keeps the thread busy.
    ahead = read(at + PART);
    // what is stored are the bytes that were hashed, also when the file on the disk changes meanwhile.
    const stored = keep?.(at / PART, new Blob([bytes]));
    await null;
    hash.update(bytes);
    await stored;
    onProgress(at + size);
  }
  return hash.digest();
}

// dumps of the same chip have one size. a few places tell most of them apart.
async function looksLike(file: Blob, other: Blob) {
  for (let i = 0; i <= 8; i++) {
    const at = Math.floor((file.size - BLOCK) / 8 * i);
    const [a, b] = await Promise.all([file, other].map(async (blob) => new Uint8Array(await blob.slice(at, at + BLOCK).arrayBuffer())));
    if (!sameBytes(a, b)) return false;
  }
  return true;
}

// the hashes of the stored files of this size, if one of them looks like this one.
export async function storedAlike(file: Blob) {
  const known = new Set((await listContexts()).filter(({ fileSize }) => fileSize === file.size).map(({ artifactHash }) => artifactHash));
  for (const hash of known) {
    const data = (await getArtifact(hash))?.data;
    if (data instanceof Blob && await looksLike(file, data)) return known;
  }
}

// a file that some project has already is not stored again.
async function readIn(file: File, id: string, onProgress: (done: number) => void): Promise<StoredFile> {
  const { size } = file;
  const known = await storedAlike(file);
  if (known) {
    const hash = await readParts(file, onProgress);
    if (known.has(hash)) return { hash, size };
  }
  return { hash: await readParts(file, onProgress, (index, part) => storePart(id, index, part)), size, parts: id };
}

// what a project holds beside its large file. the image is given as it is stored.
async function readBeside(bundle: ProjectBundle, file: Blob | Uint8Array) {
  const original = await openBytes(file);
  return takeApart(async () => {
    const { image = original, edits, ...rest } = await decodeExtras(bundle, original);
    new EditHistory().restore(edits, image);
    return { ...rest, edits, stored: packImage(bundle.metadata!.originalHash!, original, image) };
  });
}

interface Jobs {
  store: { ask: { file: File; id: string }; answer: StoredFile };
  hash: { ask: { file: File }; answer: string };
  beside: { ask: { bundle: ProjectBundle; original: Blob | Uint8Array }; answer: Awaited<ReturnType<typeof readBeside>> };
  // the notes of a project that was never analyzed.
  workspace: { ask: { workspace: unknown; original: Blob }; answer: ReturnType<typeof checkWorkspace> };
}
export type Job = { [K in keyof Jobs]: { kind: K } & Jobs[K]['ask'] }[keyof Jobs];

async function runJob(job: Job, onProgress: (done: number) => void) {
  switch (job.kind) {
    case 'store': return readIn(job.file, job.id, onProgress);
    case 'hash': return readParts(job.file, onProgress);
    case 'beside': return readBeside(job.bundle, job.original);
    case 'workspace': return checkWorkspace(job.workspace, await openBytes(job.original));
  }
}

// what the worker does. older browsers cannot send an error, only its words.
export const answerJob = (job: Job, post: (message: unknown) => void) =>
  runJob(job, (done) => post({ done })).then((answer) => post({ answer }), (error: Error) => post({ error: { name: error.name, message: error.message, code: error instanceof ToolError ? error.code : undefined } }));

const errorOf = ({ name, message, code }: { name: string; message: string; code?: ErrorCode }) =>
  code ? new ToolError(code, message) : Object.assign(new Error(message), { name });

export interface ReadOptions {
  signal?: AbortSignal;
  onProgress?: (done: number) => void;
}

// firefox 115 collects a worker that nobody holds, also in the middle of its work, and no answer comes.
const working = new Set<Worker>();

// only a worker can read from a large file at once, and hashing one takes a minute.
export function inWorker<K extends keyof Jobs>(kind: K, ask: Jobs[K]['ask'], { signal, onProgress }: ReadOptions = {}) {
  const worker = new Worker(new URL('./fileImport.worker.ts', import.meta.url), { type: 'module', name: 'file-import' });
  working.add(worker);
  return new Promise<Jobs[K]['answer']>((resolve, reject) => {
    const stop = () => reject(signal!.reason);
    signal?.addEventListener('abort', stop);
    if (signal?.aborted) stop();
    worker.onerror = (event) => reject(new Error(event.message || 'The file could not be read.'));
    worker.onmessage = ({ data }) => {
      if ('answer' in data) resolve(data.answer);
      else if ('error' in data) reject(errorOf(data.error));
      else onProgress?.(data.done);
    };
    worker.postMessage({ kind, ...ask });
  }).finally(() => {
    worker.terminate();
    working.delete(worker);
  });
}

export const hashFile = (file: File, options?: ReadOptions) => inWorker('hash', { file }, options);

// chromium hashes on the thread that asks, and 10 MiB would stop the page for 50 ms.
export const hashBytes = (data: Uint8Array) => data.length > 4 * 2 ** 20 ? hashFile(new File([data as Uint8Array<ArrayBuffer>], '')) : computeFileHash(data);

// hashes and stores a large file without holding it. its parts go away again when no project takes them.
export async function importFile<T>(file: File, options: ReadOptions, use: (stored: StoredFile) => Promise<T>): Promise<T> {
  await removeStrayParts();
  const id = crypto.randomUUID();
  try {
    return await hold(partLock(id), async () => {
      // in a private window of safari 14 and 15 a worker stores blobs that nobody can read later. the page is refused.
      await storePart(id, 0, new Blob([id]));
      return use(await inWorker('store', { file, id }, options));
    });
  } finally {
    await removeStrayParts();
  }
}
