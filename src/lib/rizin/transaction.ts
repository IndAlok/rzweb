import { openDB, unwrap, type IDBPDatabase, type IDBPTransaction } from 'idb';

const running = new Set<Promise<void>>();
let resting = false;

// blocks new work and waits for running work.
export async function storageAtRest() {
  resting = true;
  await Promise.all(running);
}

let standstill: ((still: boolean) => void) | undefined;
const still = new Set<Promise<void>>();
// true after a 20 s standstill, false when all ended.
export const onStandstill = (heard: typeof standstill) => { standstill = heard; };

function follow(tx: IDBTransaction) {
  const timer = standstill && setTimeout(() => { still.add(end); standstill?.(true); }, 20000);
  const end = new Promise<void>(resolve => {
    for (const kind of ['complete', 'abort']) tx.addEventListener(kind, () => resolve());
  }).then(() => {
    running.delete(end);
    clearTimeout(timer);
    if (still.delete(end) && !still.size) standstill?.(false);
  });
  running.add(end);
}

function followed(db: IDBPDatabase) {
  const connection = unwrap(db);
  connection.transaction = (...args) => {
    if (resting) throw new Error('This part of the page has ended.');
    const tx = IDBDatabase.prototype.transaction.apply(connection, args);
    follow(tx);
    return tx;
  };
  return db;
}

// one connection per page. yields to newer builds and reopens after loss.
// no version opens the existing one.
export function sharedDatabase(name: string, version: number | undefined, upgrade: (db: IDBPDatabase) => void) {
  let connection: Promise<IDBPDatabase> | undefined;
  let refusal: Promise<never> | undefined;
  const connect = () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let refuse: (error: Error) => void;
    refusal = new Promise<never>((_, reject) => { refuse = reject; });
    refusal.catch(() => undefined);
    return openDB(name, version, {
      upgrade(db, _before, _now, tx) {
        follow(unwrap(tx));
        upgrade(db);
      },
      // a just left page may hold the connection briefly. the request stays open.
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
    }).then(followed).catch((error) => {
      connection = undefined;
      throw error?.name === 'VersionError'
        ? new Error('A newer RzWeb has opened this storage. Reload the page to update.')
        : error;
    }).finally(() => {
      clearTimeout(timer);
      refusal = undefined;
    });
  };
  // refused storage throws at once.
  return async () => {
    connection ??= connect();
    return refusal ? Promise.race([connection, refusal]) : connection;
  };
}

type Write<Stores extends string[]> = IDBPTransaction<unknown, Stores, 'readwrite'>;

export const isStorageFull = (error: unknown) => error instanceof Error && error.name === 'QuotaExceededError';

// storage refused, as in private windows. chromium only says so in the message.
export const isStorageRefused = (error: unknown) => !globalThis.indexedDB
  || (error instanceof Error && (/^(Security|InvalidState)Error$/.test(error.name) || (error.name === 'UnknownError' && /denied permission/.test(error.message))));

// webkit private windows roll back a new row but keep its key, leaving a hole.
async function dropEmptyRows(db: IDBPDatabase, written: [store: string, key: string][]) {
  for (const [store, key] of written) {
    if (await db.getKey(store, key) !== undefined && await db.get(store, key) === undefined) await db.delete(store, key);
  }
}

// a synchronous throw in a later write can still commit earlier ones, so always await tx.done.
async function settle<Stores extends string[], Result>(tx: Write<Stores>, write: (tx: Write<Stores>) => Promise<Result>): Promise<Result> {
  let failed = false;
  tx.addEventListener('error', () => { failed = true; }, true);
  // a write resolves to its key.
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
    // abort only if no request failed, as firefox then forgets the storage was full.
    if (!failed) {
      try {
        tx.abort();
      } catch {
        // a failed commit has already ended.
      }
    }
    await tx.done.catch(() => undefined);
    await ended;
    await dropEmptyRows(tx.db as unknown as IDBPDatabase, written).catch(() => undefined);
    // webkit gives no reason when the disk is full, even for removals.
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
    // firefox lets the next transaction only remove, then frees the room.
    await begin().done;
    if (again) return atomicWrite(begin, write, false);
    // chromium and firefox errors say nothing useful here.
    throw new DOMException('There is no room left in this browser. Free space under Project storage on the home page, then try again.', 'QuotaExceededError');
  }
}

// firefox may refuse removals too, so retry in the removal only transaction.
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
