import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';

// one connection for the page. it gives way to a newer build, and the next call opens a new one after a loss.
export function sharedDatabase(name: string, version: number, upgrade: (db: IDBPDatabase) => void) {
  let connection: Promise<IDBPDatabase> | undefined;
  let refusal: Promise<never> | undefined;
  const connect = () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refuse: (error: Error) => void;
    refusal = new Promise<never>((_, reject) => { refuse = reject; });
    refusal.catch(() => undefined);
    return openDB(name, version, {
      upgrade,
      // a page that was just left can hold its connection for a moment. the request stays open for later calls.
      blocked() {
        timer = setTimeout(() => {
          refuse(new Error('An older RzWeb window still uses this storage. Close that window and retry. If there is none, restart the browser.'));
        }, 3000);
      },
      blocking(_current, _next, event) {
        connection = undefined;
        (event.target as IDBDatabase).close();
      },
      terminated() {
        connection = undefined;
      },
    }).catch((error) => {
      connection = undefined;
      throw error?.name === 'VersionError'
        ? new Error('A newer RzWeb has opened this storage. Reload the page to update.')
        : error;
    }).finally(() => {
      clearTimeout(timer);
      refusal = undefined;
    });
  };
  // a browser that refuses the storage throws at once.
  return async () => {
    connection ??= connect();
    return refusal ? Promise.race([connection, refusal]) : connection;
  };
}

type Write<Stores extends string[]> = IDBPTransaction<unknown, Stores, 'readwrite'>;

export const isStorageFull = (error: unknown) => error instanceof Error && error.name === 'QuotaExceededError';

// for an error of the connection: the site may keep nothing here, for example in a private window.
export const isStorageRefused = (error: unknown) => !globalThis.indexedDB || (error instanceof Error && /^(Security|InvalidState)Error$/.test(error.name));

// webkit undoes a new row in a private window but keeps its key, without a value. a list of all rows then has a hole.
async function dropEmptyRows(db: IDBPDatabase, written: [store: string, key: string][]) {
  for (const [store, key] of written) {
    if (await db.getKey(store, key) !== undefined && await db.get(store, key) === undefined) await db.delete(store, key);
  }
}

// IndexedDB aborts failed requests, but a synchronous exception in a later
// write can leave earlier writes eligible to commit. Always settle tx.done.
async function settle<Stores extends string[], Result>(tx: Write<Stores>, write: (tx: Write<Stores>) => Promise<Result>): Promise<Result> {
  let failed = false;
  tx.addEventListener('error', () => { failed = true; }, true);
  // a write answers with its key.
  const written: [store: string, key: string][] = [];
  tx.addEventListener('success', ({ target }) => {
    const { source, result } = target as IDBRequest;
    if (source instanceof IDBObjectStore && typeof result === 'string') written.push([source.name, result]);
  }, true);
  const ended = new Promise(resolve => {
    for (const end of ['complete', 'abort'] as const) tx.addEventListener(end, resolve);
  });
  try {
    const result = await write(tx);
    await tx.done;
    return result;
  } catch (error) {
    // a failed request ends the transaction. firefox forgets that the storage was full if the page does it first.
    if (!failed) {
      try {
        tx.abort();
      } catch {
        // the commit failed, so it has ended.
      }
    }
    await tx.done.catch(() => undefined);
    await ended;
    await dropEmptyRows(tx.db as unknown as IDBPDatabase, written).catch(() => undefined);
    // webkit gives no reason when the disk has no room at all, not even for a removal.
    throw (error as Error)?.name === 'AbortError'
      ? new DOMException('The browser could not write to its storage. The disk may be full.', 'UnknownError') : error;
  }
}

export async function atomicWrite<Stores extends string[], Result>(
  begin: () => Write<Stores>, write: (tx: Write<Stores>) => Promise<Result>, again = true,
): Promise<Result> {
  try {
    return await settle(begin(), write);
  } catch (error) {
    if (!isStorageFull(error)) throw error;
    // firefox lets the transaction after a refused one only remove rows. when it ends, the room of all removed rows is free.
    await begin().done;
    if (again) return atomicWrite(begin, write, false);
    // chromium says nothing in this error, firefox nothing helpful.
    throw new DOMException('There is no room left in this browser. Free space under Project storage on the home page, then try again.', 'QuotaExceededError');
  }
}

// firefox can refuse a removal too. then it goes into the transaction that may only remove.
export async function atomicRemoval<Stores extends string[], Result>(
  begin: () => Write<Stores>, remove: (tx: Write<Stores>, only: boolean) => Promise<Result>,
): Promise<Result> {
  try {
    return await settle(begin(), tx => remove(tx, false));
  } catch (error) {
    if (!isStorageFull(error)) throw error;
    return atomicWrite(begin, tx => remove(tx, true), false);
  }
}
