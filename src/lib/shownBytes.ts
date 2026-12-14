import { useEffect, useSyncExternalStore } from 'react';

// follows the hex cursor, kept outside page state to avoid rerenders.
export interface ShownBytes {
  cursor: number;
  from: number;
  to: number;
  size: number;
  bytes: Uint8Array | null;
  selection: Uint8Array | null;
  big: boolean;
  addresses: readonly string[];
  open?: (address: string) => void;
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
