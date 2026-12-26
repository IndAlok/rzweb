import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from '@/lib/toast';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { getContext } from '@/lib/rizin/contextStore';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { keepMarks } from '@/lib/rizin/saveMarks';
import { address64, compareAddresses } from '@/lib/rizin/mappedPage';
import { placeBookmark } from '../../mcp/src/savedMarks';

export type Bookmark = { name: string; address: Address };
const none: Bookmark[] = [];
// a private project is never stored.
const temporary = new WeakMap<RizinInstance, Bookmark[]>();
const inMemory = (instance: RizinInstance) => temporary.get(instance) ?? instance.currentFile?.start?.bookmarks ?? none;

export async function readBookmarks(id: string, instance: RizinInstance): Promise<Bookmark[]> {
  return instance.temporary ? inMemory(instance) : (await getContext(id))?.bookmarks ?? none;
}

export function useBookmarks(id: string | null, instance: RizinInstance | null, revision: number) {
  const [known, setKnown] = useState<{ instance: RizinInstance; marks: Bookmark[] }>();
  useEffect(() => {
    if (!id || !instance) return;
    let active = true;
    readBookmarks(id, instance).then(marks => { if (active) setKnown({ instance, marks }); }, error => toast.error('Bookmarks not read', { description: reasonOf(error) }));
    return () => { active = false; };
  }, [id, instance, revision]);
  const read = known?.instance === instance ? known.marks : none;
  const marks = useMemo(() => [...read].sort((a, b) => compareAddresses(address64(a.address), address64(b.address))), [read]);

  // no name takes the bookmark away.
  const setBookmark = useCallback(async (address: Address, name: string | null) => {
    if (!id || !instance) return;
    let next: Bookmark[];
    if (instance.temporary) {
      next = placeBookmark(inMemory(instance), address, name);
      temporary.set(instance, next);
    } else next = (await keepMarks(id, { bookmarks: [{ address, name }] })).bookmarks ?? none;
    // another file can be on screen by now.
    setKnown(last => last && last.instance !== instance ? last : { instance, marks: next });
  }, [id, instance]);

  return { marks, setBookmark };
}
