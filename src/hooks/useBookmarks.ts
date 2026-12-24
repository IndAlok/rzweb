import { useCallback, useEffect, useState } from 'react';
import { toast } from '@/lib/toast';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { getContext, toggleBookmark } from '@/lib/rizin/contextStore';
import { address64 } from '@/lib/rizin/mappedPage';

export type Bookmark = { name: string; address: Address };
const none: Bookmark[] = [];
// a private project is never stored.
const temporary = new WeakMap<RizinInstance, Bookmark[]>();

export function useBookmarks(id: string | null, instance: RizinInstance | null) {
  const [known, setKnown] = useState<{ instance: RizinInstance; marks: Bookmark[] }>();
  useEffect(() => {
    if (!id || !instance) return;
    let active = true;
    const read = instance.temporary ? Promise.resolve(temporary.get(instance)) : getContext(id).then(context => context?.bookmarks);
    read.then(marks => { if (active) setKnown({ instance, marks: marks ?? none }); }, error => toast.error(String(error)));
    return () => { active = false; };
  }, [id, instance]);
  const marks = known?.instance === instance ? known.marks : none;

  // no name takes the bookmark away.
  const setBookmark = useCallback(async (address: Address, name: string | null) => {
    if (!id || !instance) return;
    let next: Bookmark[];
    if (instance.temporary) {
      const others = (temporary.get(instance) ?? none).filter(mark => address64(mark.address) !== address64(address));
      next = name ? [...others, { name, address }] : others;
      temporary.set(instance, next);
    } else next = await toggleBookmark(id, address, name);
    setKnown({ instance, marks: next });
  }, [id, instance]);

  return { marks, setBookmark };
}
