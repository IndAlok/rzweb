import { useEffect } from 'react';
import { create } from 'zustand';
import { getContext, saveNotes } from '@/lib/rizin/contextStore';

interface Notes {
  // undefined while they are read.
  text?: string;
  error: string;
}

const none: Notes = { error: '' };
// one text for all fields that show the notes of a project.
const useAll = create<Record<string, Notes | undefined>>()(() => ({}));
const written = new Map<string, string>();
const saves = new Map<string, Promise<void>>();

const put = (id: string, change: Partial<Notes>) => useAll.setState(all => ({ [id]: { ...none, ...all[id], ...change } }));
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

// a private project keeps its notes only as long as it is open.
export function useNotes(id: string, temporary: boolean) {
  const { text, error } = useAll(all => all[id]) ?? none;

  useEffect(() => {
    if (temporary) return;
    let ignore = false;
    // what was typed last is stored first.
    void (saves.get(id) ?? Promise.resolve()).then(() => getContext(id)).then(project => {
      if (ignore) return;
      written.set(id, project?.notes ?? '');
      put(id, { text: project?.notes ?? '', error: '' });
    }).catch(failure => { if (!ignore) put(id, { error: reason(failure) }); });
    return () => { ignore = true; };
  }, [id, temporary]);

  // every change is saved, one after another. a failed one is part of the next.
  const change = (next: string) => {
    put(id, { text: next });
    if (temporary) return;
    saves.set(id, (saves.get(id) ?? Promise.resolve()).then(async () => {
      await saveNotes(id, next, written.get(id) ?? '');
      written.set(id, next);
      put(id, { error: '' });
    }).catch(failure => put(id, { error: 'The last change is not saved. ' + reason(failure) })));
  };
  return { text: temporary ? text ?? '' : text, error, change };
}
