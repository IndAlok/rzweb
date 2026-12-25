import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { atomicRemoval, atomicWrite, sharedDatabase } from '../transaction';

// a page of an older build keeps its connection and does not react to an upgrade.
async function olderWindow(name: string) {
  const request = indexedDB.open(name, 1);
  return new Promise<IDBDatabase>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

afterEach(() => { vi.useRealTimers(); });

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
  // webkit does this when the disk has no room at all, also when rows are only removed.
  await expect(change(() => db.transaction('rows', 'readwrite'), async tx => { tx.abort(); }))
    .rejects.toThrow('The browser could not write to its storage. The disk may be full.');
});
