import { useEffect, useState } from 'react';
import { storedBytes } from '@/lib/rizin/contextStore';
import type { LoadedFile } from '@/stores';

const read = new WeakMap<object, ReturnType<typeof storedBytes>>();

// saved projects hold no bytes here, so they come from the store.
export function useFileBytes(file: LoadedFile | null | undefined): Uint8Array | Blob | null {
  const [stored, setStored] = useState<{ tab: object; bytes: Uint8Array | Blob } | null>(null);
  const { tab, data, artifactHash } = file ?? {};
  useEffect(() => {
    if (!tab || data || !artifactHash) return;
    let left = false;
    if (!read.has(tab)) read.set(tab, storedBytes(artifactHash));
    read.get(tab)!.then(bytes => { if (bytes && !left) setStored({ tab, bytes }); }, () => read.delete(tab));
    return () => { left = true; };
  }, [tab, data, artifactHash]);
  return data ?? (stored && stored.tab === tab ? stored.bytes : null);
}
