import { useCallback, useSyncExternalStore } from 'react';
import type { RizinInstance } from '@/lib/rizin';

// how far the running request has read a large file.
export function useReading(instance: RizinInstance | null) {
  const subscribe = useCallback((changed: () => void) => instance?.onStateChanged(changed) ?? (() => {}), [instance]);
  return useSyncExternalStore(subscribe, () => instance?.reading ?? null);
}
