import { useEffect } from 'react';
import { usePanelRef } from 'react-resizable-panels';

// a group recalls the last size of a panel, so another size has to be set.
export function usePanelSize(size: string, shown: boolean) {
  const panel = usePanelRef();
  // the group knows a new panel only after its next render.
  useEffect(() => queueMicrotask(() => panel.current?.resize(size)), [panel, size, shown]);
  return panel;
}
