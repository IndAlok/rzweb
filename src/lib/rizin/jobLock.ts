import { deleteDB, openDB, type IDBPDatabase } from 'idb';

// shared lock held while work runs, released with its page or worker.
// without web locks, a gone worker's databases close, while open ones block deletion.
export async function hold<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(name, { mode: 'shared' }, run) as Promise<T>;
  let held: IDBPDatabase | undefined;
  try {
    held = await openDB(name);
  } catch {
    // a full storage is no reason to refuse the work.
  }
  try {
    return await run();
  } finally {
    if (held) {
      held.close();
      void deleteDB(name).catch(() => undefined);
    }
  }
}

// safari 15 keeps a gone page's worker locks, not page locks, so worker locks name their page.
const OF = ' of ';
let page: string | undefined;
export function pageLock(): string | undefined {
  if (!page && navigator.locks) {
    page = 'rzweb-page:' + crypto.randomUUID();
    navigator.locks.request(page, () => new Promise(() => undefined)).catch(() => undefined);
  }
  return page;
}

export async function heldOf(names: string[]): Promise<Set<string>> {
  if (navigator.locks) {
    const all = new Set((await navigator.locks.query()).held?.map(lock => lock.name));
    const held = new Set([...all].map(lock => lock!.split(OF)).filter(([, owner]) => !owner || all.has(owner)).map(([name]) => name));
    return new Set(names.filter(name => held.has(name)));
  }
  // a duplicate request would queue behind the first and never report.
  const held = await Promise.all(names.map(name => new Promise<boolean>((resolve) => {
    deleteDB(name, { blocked: () => resolve(true) }).then(() => resolve(false), () => resolve(false));
    setTimeout(resolve, 500, true);
  })));
  return new Set(names.filter((_, i) => held[i]));
}

// a job without its lock ended with its worker.
const lockOf = (jobId: string) => 'rzweb-job:' + jobId;
export const holdOf = <T>(name: string, run: () => Promise<T>, owner?: string) => hold(name + (owner && navigator.locks ? OF + owner : ''), run);
export const holdJob = <T>(jobId: string, run: () => Promise<T>, owner?: string) => holdOf(lockOf(jobId), run, owner);
export async function runningJobs(jobIds: string[]): Promise<Set<string>> {
  const held = await heldOf(jobIds.map(lockOf));
  return new Set(jobIds.filter(id => held.has(lockOf(id))));
}
