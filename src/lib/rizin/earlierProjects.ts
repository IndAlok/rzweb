import type { StoredArtifact } from '../context/types';
import { openEarlier, takeEarlier } from './contextList';
import { STORES } from './takeOver';
import { atomicRemoval } from './transaction';

export async function earlierBytes() {
  const old = await openEarlier();
  let bytes = 0;
  for (const [store, size] of [
    ['artifacts', (row: StoredArtifact) => row.fileSize || 0], ['revisions', (row: { rzdb?: Uint8Array }) => row.rzdb?.byteLength ?? 0],
  ] as const) {
    if (!old.objectStoreNames.contains(store)) continue;
    for (let cursor = await old.transaction(store).store.openCursor(); cursor; cursor = await cursor.continue()) bytes += size(cursor.value);
  }
  return bytes;
}

export async function removeEarlier() {
  const problem = await takeEarlier();
  if (problem) throw new Error(problem);
  const old = await openEarlier();
  await atomicRemoval(() => old.transaction(STORES, 'readwrite'), async tx => {
    for (const store of STORES) await tx.objectStore(store).clear();
  });
}
