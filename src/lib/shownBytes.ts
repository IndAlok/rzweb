import { useEffect, useSyncExternalStore } from 'react';

// what the cursor of a hex view stands on. it changes with every step, so the parts around the view take it from here
// and the page does not render for it.
export interface ShownBytes {
  cursor: number;
  // the selection, up to the byte before to.
  from: number;
  to: number;
  // of the whole file.
  size: number;
  // from the cursor on, as many as a value needs. null while they are read.
  bytes: Uint8Array | null;
  // the byte order of the file.
  big: boolean;
  // where the byte is in memory.
  addresses: readonly string[];
  open?: (address: string) => void;
  // null while editing is locked.
  write: ((offset: number, bytes: Uint8Array) => Promise<boolean>) | null;
}

export type HexPane = 'main' | 'second';

const shown: Record<HexPane, ShownBytes | null> = { main: null, second: null };
const listeners = new Set<() => void>();
const show = (pane: HexPane, bytes: ShownBytes | null) => {
  shown[pane] = bytes;
  for (const listener of listeners) listener();
};
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function useShowBytes(pane: HexPane, bytes: ShownBytes) {
  useEffect(() => { show(pane, bytes); }, [pane, bytes]);
  useEffect(() => () => show(pane, null), [pane]);
}

export const useShownBytes = (pane: HexPane) => useSyncExternalStore(listen, () => shown[pane]);
