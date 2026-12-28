import { openDB } from 'idb';
import { vi } from 'vitest';
import { answerJob, type Job } from '../fileImport';
import { FileReaderSync } from './fileReaderSync';

class ImportWorker {
  onmessage?: (event: { data: unknown }) => void;
  stopped = false;
  postMessage(job: Job) {
    void answerJob(job, (data) => {
      // the oldest browsers cannot clone errors.
      if (Object.values(data as object).some(value => value instanceof Error)) throw new DOMException('The object can not be cloned.', 'DataCloneError');
      if (!this.stopped) this.onmessage?.({ data: structuredClone(data) });
    });
  }
  terminate() {
    this.stopped = true;
  }
}

const held: string[] = [];
const locks = {
  query: async () => ({ held: held.map((name) => ({ name })) }),
  async request(name: string, _shared: LockOptions, work: () => Promise<unknown>) {
    held.push(name);
    try { return await work(); } finally { held.splice(held.indexOf(name), 1); }
  },
};

export function stubImportWorker() {
  if (!globalThis.navigator?.locks) vi.stubGlobal('navigator', { locks });
  vi.stubGlobal('FileReaderSync', FileReaderSync);
  vi.stubGlobal('Worker', ImportWorker);
}

export async function storedFiles() {
  const db = await openDB('rzweb-projects');
  const found = await db.getAllKeys('artifacts');
  db.close();
  return found as string[];
}
