import { afterEach, expect, it, vi } from 'vitest';
import type { RizinInstance } from '../RizinInstance';
import { compareFunctions, withReadOnlyFile } from '../compareProject';

const terminate = vi.hoisted(() => vi.fn());
// an engine that never answers.
vi.mock('../RizinLoader', () => ({
  createRizinWorker: async () => Object.assign(new EventTarget(), { postMessage: () => {}, terminate }),
}));
vi.mock('../contextStore', () => ({
  getContext: async () => ({ id: 'before', name: 'slow.so', artifactHash: 'ab' }),
  getArtifact: async () => ({ data: new Blob(['code']) }),
  getRevision: async () => null,
}));

afterEach(() => {
  terminate.mockClear();
  vi.useRealTimers();
});

it('reads the baseline of a comparison until the person cancels', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const ended = vi.fn();
  const comparing = compareFunctions({} as RizinInstance, { contextId: 'before', revisionId: null, signal: controller.signal },
    { baseline: '0x10', current: '0x10' }, {} as never).catch(ended);
  await vi.advanceTimersByTimeAsync(3600000);
  expect(ended).not.toHaveBeenCalled();
  expect(terminate).not.toHaveBeenCalled();
  controller.abort();
  await comparing;
  expect(ended.mock.calls[0][0].message).toBe('Read cancelled.');
  expect(terminate).toHaveBeenCalledOnce();
});

it('ends every other reading of a copy after 90 seconds and names the file', async () => {
  vi.useFakeTimers();
  const reading = withReadOnlyFile({ name: 'slow.so', data: new Blob(['code']) }, async () => {}).catch(error => error.message);
  await vi.advanceTimersByTimeAsync(90000);
  expect(await reading).toMatch(/^Rizin did not finish reading slow\.so in 90 seconds\./);
  expect(terminate).toHaveBeenCalledOnce();
});
