import { useEffect, useSyncExternalStore } from 'react';
import type { MenuEntry } from '@/components/ui';

// the selected row of a view and what can be done with it.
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

// hands the row to the bar of a small screen, which has no pointer that rests on a row.
export function useRowActions(row: RowActions | null) {
  useEffect(() => {
    if (!row) return;
    show(row);
    return () => { if (shown === row) show(null); };
  }, [row]);
}

export const useShownRow = () => useSyncExternalStore(listen, () => shown);
