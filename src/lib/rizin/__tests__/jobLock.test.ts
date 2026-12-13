import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, expect, it, vi } from 'vitest';
import { holdJob, pageLock, runningJobs } from '../jobLock';

afterEach(() => vi.unstubAllGlobals());

for (const kind of ['with', 'without']) it(`knows which jobs still run ${kind} web locks`, async ({ skip }) => {
  skip(kind === 'with' && !navigator.locks, 'this node has no web locks');
  if (kind === 'without') vi.stubGlobal('navigator', {});
  let finish = () => {};
  let job!: Promise<string>;
  await new Promise<void>(held => {
    job = holdJob('first', () => new Promise(resolve => { finish = () => resolve('done'); held(); }));
  });
  expect(await runningJobs(['first', 'never'])).toEqual(new Set(['first']));
  expect(await runningJobs(['first'])).toEqual(new Set(['first']));
  finish();
  expect(await job).toBe('done');
  expect(await runningJobs(['first'])).toEqual(new Set());
  await expect(holdJob('failing', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
  expect(await runningJobs(['failing'])).toEqual(new Set());
});

it('a job whose page is gone does not count, also when its lock stayed', async ({ skip }) => {
  skip(!navigator.locks, 'this node has no web locks');
  void holdJob('here', () => new Promise(() => {}), pageLock());
  void holdJob('left', () => new Promise(() => {}), 'rzweb-page:closed');
  await vi.waitFor(async () => expect((await navigator.locks.query()).held).toHaveLength(3));
  expect(await runningJobs(['here', 'left'])).toEqual(new Set(['here']));
});

it('a job whose worker is gone is free, and leaves no database behind', async () => {
  vi.stubGlobal('navigator', {});
  // browsers close a dead worker's connections.
  (await openDB('rzweb-job:gone')).close();
  expect(await runningJobs(['gone'])).toEqual(new Set());
  expect((await indexedDB.databases()).map(({ name }) => name).filter(name => name?.startsWith('rzweb-job:'))).toEqual([]);
});

it('runs a job when the storage has no room for its lock', async () => {
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('full', 'QuotaExceededError'); } });
  expect(await holdJob('full', async () => 'done')).toBe('done');
});
