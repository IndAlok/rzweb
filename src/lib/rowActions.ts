import { useEffect, useSyncExternalStore } from 'react';
import type { MenuEntry } from '@/components/ui';

export interface RowActions {
  label: string;
  entries: () => MenuEntry[];
}

let shown: RowActions | null = null;
const listeners = new Set<() => void>();

const show = (row: RowActions | null) => {
  shown = row;
  for (const listener of listeners) listener();
};
const listen = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

// small screens have no hover, so a bar shows row actions.
export function useRowActions(row: RowActions | null) {
  useEffect(() => {
    if (!row) return;
    show(row);
    return () => { if (shown === row) show(null); };
  }, [row]);
}

export const useShownRow = () => useSyncExternalStore(listen, () => shown);
