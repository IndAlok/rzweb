import { afterEach, expect, it, vi } from 'vitest';
import { watchMemory } from '../memory';
import { noted } from '../failures';
import { toast, useMessages } from '../toast';

afterEach(() => {
  toast.dismiss();
  vi.unstubAllGlobals();
});

it('says once that the page ran out of memory, and nothing about other errors', () => {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  watchMemory();
  const fails = (message: string) => page.dispatchEvent(Object.assign(new Event('error'), { message }));
  fails('Script error.');
  expect(useMessages.getState().notices).toEqual([]);
  fails('uncaught exception: out of memory');
  fails('uncaught exception: out of memory');
  expect(useMessages.getState().notices).toMatchObject([{ kind: 'error', title: 'This page has no memory left' }]);
  expect(noted().map(({ message }) => message)).not.toContain('Script error.');
});
