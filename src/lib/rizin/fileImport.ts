import { fileGone } from '../../../mcp/src/fileBytes';
import { Sha256 } from '../../../mcp/src/sha256';
import { hold } from './jobLock';
import { listContexts, partLock, removeStrayParts, storePart, type StoredFile } from './contextStore';

const PART = 32 * 2 ** 20;

async function readParts(file: File, onProgress: (done: number) => void, keep?: (index: number, part: Blob) => Promise<void>) {
  const hash = new Sha256();
  for (let at = 0; at < file.size; at += PART) {
    const size = Math.min(PART, file.size - at);
    const bytes = await file.slice(at, at + size).arrayBuffer().then((data) => new Uint8Array(data), () => null);
    if (bytes?.length !== size) throw fileGone(file.name);
    // what is stored are the bytes that were hashed, also when the file on the disk changes meanwhile.
    const stored = keep?.(at / PART, new Blob([bytes]));
    hash.update(bytes);
    await stored;
    onProgress(at + size);
  }
  return hash.digest();
}

// what the worker does. a file that some project has already is not stored again.
export async function readIn(file: File, id: string, onProgress: (done: number) => void): Promise<StoredFile> {
  const { size } = file;
  const known = (await listContexts()).filter(({ fileSize }) => fileSize === size).map(({ artifactHash }) => artifactHash);
  if (known.length) {
    const hash = await readParts(file, onProgress);
    if (known.includes(hash)) return { hash, size };
  }
  return { hash: await readParts(file, onProgress, (index, part) => storePart(id, index, part)), size, parts: id };
}

interface Options {
  signal?: AbortSignal;
  onProgress?: (done: number) => void;
}

// hashes and stores a large file without holding it. its parts go away again when no project takes them.
export async function importFile<T>(file: File, { signal, onProgress }: Options, use: (stored: StoredFile) => Promise<T>): Promise<T> {
  await removeStrayParts();
  const id = crypto.randomUUID();
  const worker = new Worker(new URL('./fileImport.worker.ts', import.meta.url), { type: 'module', name: 'file-import' });
  try {
    return await hold(partLock(id), async () => use(await new Promise<StoredFile>((resolve, reject) => {
      const stop = () => reject(signal!.reason);
      signal?.addEventListener('abort', stop);
      if (signal?.aborted) stop();
      worker.onerror = (event) => reject(new Error(event.message || 'The file could not be read.'));
      worker.onmessage = ({ data }) => {
        if (data.stored) resolve(data.stored);
        else if (data.error) reject(data.error);
        else onProgress?.(data.done);
      };
      worker.postMessage({ file, id });
    })));
  } finally {
    worker.terminate();
    await removeStrayParts();
  }
}
