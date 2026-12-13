import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, expect, it, vi } from 'vitest';
import { hashFile } from '../fileImport';

setFlagsFromString('--expose-gc');
const collect = runInNewContext('gc') as () => void;

afterEach(() => vi.unstubAllGlobals());

it('holds the worker until it has answered', async () => {
  const made: WeakRef<FakeWorker>[] = [];
  class FakeWorker {
    onmessage?: (event: { data: unknown }) => void;
    constructor() { made.push(new WeakRef(this)); }
    postMessage() {}
    terminate() {}
  }
  vi.stubGlobal('Worker', FakeWorker);
  const heard = vi.fn();
  void hashFile(new File(['abc'], '')).then(heard);
  const passes = async () => {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      collect();
    }
  };
  await passes();
  expect(made[0].deref()).toBeDefined();
  made[0].deref()!.onmessage!({ data: { answer: 'hash' } });
  await passes();
  expect(heard).toHaveBeenCalledWith('hash');
  expect(made[0].deref()).toBeUndefined();
});
