import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { watchStorage } from '../../standstill';
import { useMessages } from '../../toast';
import { atomicRemoval, atomicWrite, isStorageRefused, onStandstill, sharedDatabase } from '../transaction';

// an older page keeps its connection through an upgrade.
async function olderWindow(name: string) {
  const request = indexedDB.open(name, 1);
  return new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('waits for an older page that is still closing', async () => {
  const old = await olderWindow('closing');
  const opened = sharedDatabase('closing', 2, db => { db.createObjectStore('rows'); })();
  setTimeout(() => old.close(), 200);
  expect((await opened).version).toBe(2);
});

it('names an older window that stays open, and goes on once it is closed', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const old = await olderWindow('held');
  const requests = vi.spyOn(indexedDB, 'open');
  const open = sharedDatabase('held', 2, db => { db.createObjectStore('rows'); });
  const reason = () => open().then(() => 'opened', (error: Error) => error.message);
  const first = reason();
  await vi.waitFor(() => { expect(vi.getTimerCount()).toBe(1); });
  await vi.advanceTimersByTimeAsync(3000);
  expect(await first).toContain('An older RzWeb window still uses this storage');
  expect(await reason()).toBe(await first);
  old.close();
  await vi.waitFor(async () => { expect(await reason()).toBe('opened'); });
  expect((await open()).version).toBe(2);
  expect(requests).toHaveBeenCalledTimes(1);
});

it.each([atomicWrite, atomicRemoval])('says what an abort without a reason can mean in %o', async change => {
  const db = await sharedDatabase('aborted', 1, rows => { rows.createObjectStore('rows'); })();
  // webkit does this on a full disk, even for deletes only.
  await expect(change(() => db.transaction('rows', 'readwrite'), async tx => { tx.abort(); }))
    .rejects.toThrow('The browser could not write to its storage. The disk may be full.');
});

it('leaves no key without a value where the browser undoes only the value of a new row', async () => {
  const db = await sharedDatabase('undone', 1, rows => { rows.createObjectStore('rows'); })();
  await db.put('rows', 'before', 'old');
  await expect(atomicWrite(() => db.transaction('rows', 'readwrite'), async tx => {
    // as webkit in a private window.
    tx.addEventListener('abort', () => { void db.put('rows', undefined, 'new'); });
    await tx.store.put('after', 'old');
    await tx.store.put('after', 'new');
    throw new Error('refused');
  })).rejects.toThrow('refused');
  expect([await db.getAllKeys('rows'), await db.getAll('rows')]).toEqual([['old'], ['before']]);
});

it.each([
  ['blocks the data of this site', () => { throw new DOMException('The operation is insecure.', 'SecurityError'); }, true],
  ['has no storage in a private window', () => {
    return Object.create(IDBOpenDBRequest.prototype, {
      error: { value: new DOMException('A mutation operation was attempted.', 'InvalidStateError') },
      addEventListener: { value: (type: string, listener: () => void) => { if (type === 'error') setTimeout(listener); } },
      removeEventListener: { value: () => undefined },
    });
  }, true],
  ['blocks the data of all sites', () => { throw new DOMException('The user denied permission to access the database.', 'UnknownError'); }, true],
  ['cannot read a damaged one', () => { throw new DOMException('Internal error opening backing store.', 'UnknownError'); }, false],
])('knows that a browser %s', async (_name, open, refused) => {
  vi.spyOn(indexedDB, 'open').mockImplementation(open);
  const problem = await sharedDatabase('refused', 1, () => undefined)().catch((error: unknown) => error);
  expect(isStorageRefused(problem)).toBe(refused);
});

it('says when a transaction stands still, and takes it back when it goes on', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  watchStorage();
  const db = await sharedDatabase('still', 1, rows => { rows.createObjectStore('rows'); })();
  const titles = () => useMessages.getState().notices.map(({ title }) => title);
  const first = db.transaction('rows', 'readwrite');
  let more = true;
  const keep = (): void => { if (more) void first.store.get('a').then(keep); };
  keep();
  const waiting = db.get('rows', 'a');
  await vi.advanceTimersByTimeAsync(19999);
  expect(titles()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(titles()).toEqual(['The storage of this browser does not answer']);
  more = false;
  await first.done;
  await waiting;
  await vi.waitFor(() => expect(titles()).toEqual([]));
  onStandstill(undefined);
  expect(vi.getTimerCount()).toBe(0);
});
