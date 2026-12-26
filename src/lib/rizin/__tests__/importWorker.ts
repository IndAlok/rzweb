import { openDB } from 'idb';
import { vi } from 'vitest';
import { answerJob, type Job } from '../fileImport';
import { FileReaderSync } from './fileReaderSync';

// runs the work of the import worker beside the test.
class ImportWorker {
  onmessage?: (event: { data: unknown }) => void;
  stopped = false;
  postMessage(job: Job) {
    void answerJob(job, (data) => {
      // the oldest browsers cannot send an error.
      if (Object.values(data as object).some(value => value instanceof Error)) throw new DOMException('The object can not be cloned.', 'DataCloneError');
      if (!this.stopped) this.onmessage?.({ data: structuredClone(data) });
    });
  }
  terminate() {
    this.stopped = true;
  }
}

// node has them from version 24 on.
const held = new Set<string>();
const locks = {
  query: async () => ({ held: [...held].map((name) => ({ name })) }),
  async request(name: string, work: () => Promise<unknown>) {
    held.add(name);
    try { return await work(); } finally { held.delete(name); }
  },
};

export function stubImportWorker() {
  if (!globalThis.navigator?.locks) vi.stubGlobal('navigator', { locks });
  vi.stubGlobal('FileReaderSync', FileReaderSync);
  vi.stubGlobal('Worker', ImportWorker);
}

// what the store holds of files and their parts.
export async function storedFiles() {
  const db = await openDB('rzweb-contexts');
  const found = await db.getAllKeys('artifacts');
  db.close();
  return found as string[];
}
