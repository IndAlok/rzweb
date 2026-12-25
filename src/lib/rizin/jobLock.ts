import { deleteDB, openDB, type IDBPDatabase } from 'idb';

// a lock is held as long as its work takes, and ends with its page or worker.
// a browser without web locks still closes the databases of a worker that is gone, and an open one cannot be deleted.
export async function hold<T>(name: string, run: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(name, run) as Promise<T>;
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

// safari 15 keeps the lock of a worker whose page is gone, but never one of the page. so the lock of a worker names its page.
const OF = ' of ';
let page: string | undefined;
export function pageLock(): string | undefined {
  if (!page && navigator.locks) {
    page = 'rzweb-page:' + crypto.randomUUID();
    navigator.locks.request(page, () => new Promise(() => undefined)).catch(() => undefined);
  }
  return page;
}

// those of the names that are held now.
export async function heldOf(names: string[]): Promise<Set<string>> {
  if (navigator.locks) {
    const all = new Set((await navigator.locks.query()).held?.map(lock => lock.name));
    const held = new Set([...all].map(lock => lock!.split(OF)).filter(([, owner]) => !owner || all.has(owner)).map(([name]) => name));
    return new Set(names.filter(name => held.has(name)));
  }
  // a second look at the same one waits behind the first and hears nothing.
  const held = await Promise.all(names.map(name => new Promise<boolean>((resolve) => {
    deleteDB(name, { blocked: () => resolve(true) }).then(() => resolve(false), () => resolve(false));
    setTimeout(resolve, 500, true);
  })));
  return new Set(names.filter((_, i) => held[i]));
}

// a worker holds a lock while its job runs. a job without one ended with its worker.
const lockOf = (jobId: string) => 'rzweb-job:' + jobId;
export const holdJob = <T>(jobId: string, run: () => Promise<T>, owner?: string) =>
  hold(lockOf(jobId) + (owner && navigator.locks ? OF + owner : ''), run);
export async function runningJobs(jobIds: string[]): Promise<Set<string>> {
  const held = await heldOf(jobIds.map(lockOf));
  return new Set(jobIds.filter(id => held.has(lockOf(id))));
}
