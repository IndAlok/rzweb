import { useEffect, useState } from 'react';
import { storedBytes } from '@/lib/rizin/contextStore';
import type { LoadedFile } from '@/stores';

// what was read once for a file tab.
const read = new WeakMap<object, ReturnType<typeof storedBytes>>();

// the bytes of the open file for a picture of it. a saved project holds none, they come from the store.
export function useFileBytes(file: LoadedFile | null | undefined): Uint8Array | Blob | null {
  const [stored, setStored] = useState<{ tab: object; bytes: Uint8Array | Blob } | null>(null);
  const { tab, data, artifactHash } = file ?? {};
  useEffect(() => {
    if (!tab || data || !artifactHash) return;
    let left = false;
    if (!read.has(tab)) read.set(tab, storedBytes(artifactHash));
    // the session reads the same file and says what is wrong with it.
    read.get(tab)!.then(bytes => { if (bytes && !left) setStored({ tab, bytes }); }, () => read.delete(tab));
    return () => { left = true; };
  }, [tab, data, artifactHash]);
  return data ?? (stored && stored.tab === tab ? stored.bytes : null);
}
