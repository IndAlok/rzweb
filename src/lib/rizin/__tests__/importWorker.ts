import { openDB } from 'idb';
import { vi } from 'vitest';
import { runJob, type Job } from '../fileImport';
import { FileReaderSync } from './fileReaderSync';

// runs the work of the import worker beside the test.
class ImportWorker {
  onmessage?: (event: { data: unknown }) => void;
  stopped = false;
  postMessage(job: Job) {
    const post = (data: unknown) => { if (!this.stopped) this.onmessage?.({ data }); };
    runJob(job, (done) => post({ done })).then((answer) => post({ answer }), (error) => post({ error }));
  }
  terminate() {
    this.stopped = true;
  }
}

export function stubImportWorker() {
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
