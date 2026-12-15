import { useEffect, useRef } from 'react';
import { COARSE } from '@/lib/screens';

interface Watcher { onclose: (() => void) | null; destroy: () => void }

// android's back gesture closes the overlay. elsewhere the page's buttons remain.
export function useCloseRequest(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => { latest.current = close; });
  useEffect(() => {
    const { CloseWatcher } = window as unknown as { CloseWatcher?: new () => Watcher };
    if (!open || !CloseWatcher || !window.matchMedia(COARSE).matches) return;
    const watcher = new CloseWatcher();
    watcher.onclose = () => latest.current();
    return () => {
      watcher.onclose = null;
      watcher.destroy();
    };
  }, [open]);
}
