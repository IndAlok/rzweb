import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from '@/lib/toast';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { getContext, toggleBookmark } from '@/lib/rizin/contextStore';
import { address64, compareAddresses } from '@/lib/rizin/mappedPage';

export type Bookmark = { name: string; address: Address };
const none: Bookmark[] = [];
// a private project is never stored.
const temporary = new WeakMap<RizinInstance, Bookmark[]>();

export async function readBookmarks(id: string, instance: RizinInstance): Promise<Bookmark[]> {
  return (instance.temporary ? temporary.get(instance) : (await getContext(id))?.bookmarks) ?? none;
}

export function useBookmarks(id: string | null, instance: RizinInstance | null) {
  const [known, setKnown] = useState<{ instance: RizinInstance; marks: Bookmark[] }>();
  useEffect(() => {
    if (!id || !instance) return;
    let active = true;
    readBookmarks(id, instance).then(marks => { if (active) setKnown({ instance, marks }); }, error => toast.error(String(error)));
    return () => { active = false; };
  }, [id, instance]);
  const read = known?.instance === instance ? known.marks : none;
  const marks = useMemo(() => [...read].sort((a, b) => compareAddresses(address64(a.address), address64(b.address))), [read]);

  // no name takes the bookmark away.
  const setBookmark = useCallback(async (address: Address, name: string | null) => {
    if (!id || !instance) return;
    let next: Bookmark[];
    if (instance.temporary) {
      const others = (temporary.get(instance) ?? none).filter(mark => address64(mark.address) !== address64(address));
      next = name ? [...others, { name, address }] : others;
      temporary.set(instance, next);
    } else next = await toggleBookmark(id, address, name);
    // another file can be on screen by now.
    setKnown(last => last && last.instance !== instance ? last : { instance, marks: next });
  }, [id, instance]);

  return { marks, setBookmark };
}
