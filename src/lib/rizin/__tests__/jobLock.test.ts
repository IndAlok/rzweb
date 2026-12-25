import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, expect, it, vi } from 'vitest';
import { holdJob, runningJobs } from '../jobLock';

afterEach(() => vi.unstubAllGlobals());

for (const kind of ['with', 'without']) (kind === 'with' && !navigator.locks ? it.skip : it)(`knows which jobs still run ${kind} web locks`, async () => {
  if (kind === 'without') vi.stubGlobal('navigator', {});
  let finish = () => {};
  let job!: Promise<string>;
  await new Promise<void>(held => {
    job = holdJob('first', () => new Promise(resolve => { finish = () => resolve('done'); held(); }));
  });
  expect(await runningJobs(['first', 'never'])).toEqual(new Set(['first']));
  // a second look does not disturb the job.
  expect(await runningJobs(['first'])).toEqual(new Set(['first']));
  finish();
  expect(await job).toBe('done');
  expect(await runningJobs(['first'])).toEqual(new Set());
  await expect(holdJob('failing', () => Promise.reject(new Error('no')))).rejects.toThrow('no');
  expect(await runningJobs(['failing'])).toEqual(new Set());
});

it('a job whose worker is gone is free, and leaves no database behind', async () => {
  vi.stubGlobal('navigator', {});
  // a browser closes the connections of a worker that ends.
  (await openDB('rzweb-job:gone')).close();
  expect(await runningJobs(['gone'])).toEqual(new Set());
  expect((await indexedDB.databases()).map(({ name }) => name).filter(name => name?.startsWith('rzweb-job:'))).toEqual([]);
});

it('runs a job when the storage has no room for its lock', async () => {
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('indexedDB', { open: () => { throw new DOMException('full', 'QuotaExceededError'); } });
  expect(await holdJob('full', async () => 'done')).toBe('done');
});
