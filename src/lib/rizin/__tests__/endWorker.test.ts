import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';

async function pair() {
  const { endWorker } = await import('../endWorker');
  vi.resetModules();
  const scope = new EventTarget();
  vi.stubGlobal('self', scope);
  const { endWhenAsked } = await import('../endWorker');
  const { sharedDatabase } = await import('../transaction');
  endWhenAsked();
  const heard = vi.fn();
  scope.addEventListener('message', heard);
  const worker = { terminate: vi.fn(), postMessage: vi.fn((data: unknown) => { scope.dispatchEvent(new MessageEvent('message', { data })); }) };
  const db = await sharedDatabase('end-' + crypto.randomUUID(), 1, db => { db.createObjectStore('rows'); })();
  return { worker, heard, db, end: () => endWorker(worker as unknown as Worker) };
}

beforeEach(() => { vi.stubGlobal('navigator', { userAgent: SAFARI }); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('lets a worker in safari finish its transaction, and begin no other', async () => {
  const { worker, heard, db, end } = await pair();
  const tx = db.transaction('rows', 'readwrite');
  let written = false;
  void tx.done.then(() => { written = true; });
  worker.terminate.mockImplementation(() => expect(written).toBe(true));
  void tx.store.put(1, 'a');
  const ended = end();
  await tx.store.put(2, 'b');
  expect(worker.terminate).not.toHaveBeenCalled();
  expect(() => db.transaction('rows')).toThrow();
  await ended;
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(heard).not.toHaveBeenCalled();
});

it('waits longer for a worker that has heard it, and one second for one that computes', async () => {
  const { worker, db, end } = await pair();
  const tx = db.transaction('rows', 'readwrite');
  let more = true;
  const keep = (): void => { if (more) void tx.store.get('a').then(keep); };
  keep();
  const slow = end();
  await new Promise(resolve => setTimeout(resolve, 1200));
  expect(worker.terminate).not.toHaveBeenCalled();
  more = false;
  await slow;
  expect(worker.terminate).toHaveBeenCalledOnce();

  vi.useFakeTimers();
  worker.terminate.mockClear();
  worker.postMessage.mockImplementation(() => undefined);
  const busy = end();
  vi.advanceTimersByTime(999);
  expect(worker.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  await busy;
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('ends a worker at once in the other browsers', async () => {
  const { worker, end } = await pair();
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36' });
  void end();
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(worker.postMessage).not.toHaveBeenCalled();
});
