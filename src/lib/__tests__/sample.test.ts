import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listContexts } from '../rizin/contextStore';
import { fillDisk } from '../rizin/__tests__/fullDisk';
import { openSample } from '../sample';

const data = Uint8Array.from(readFileSync('samples/harbour.elf'));
beforeEach(() => { vi.stubGlobal('fetch', async () => new Response(data)); });
afterEach(() => { vi.unstubAllGlobals(); });

it('opens the sample in memory when there is no room for a project', async () => {
  const disk = fillDisk();
  const file = { name: 'harbour', size: data.length, analysisDepth: 2 };
  expect(await openSample(false, 2)).toMatchObject({ ...file, temporary: true, data });
  disk.full = false;
  expect((await openSample(false, 2)).temporary).toBeFalsy();
  expect(await listContexts()).toHaveLength(1);
});
