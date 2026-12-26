import { useEffect } from 'react';
import { create } from 'zustand';
import { getContext } from '@/lib/rizin/contextStore';
import { keptMarks, onKeptMarks, setKeptMarks } from '@/lib/rizin/keptMarks';
import { keepMarks } from '@/lib/rizin/saveMarks';
import { toast } from '@/lib/toast';
import { useTabStore } from '@/stores';

interface Notes {
  // undefined while they are read.
  text?: string;
  error: string;
}

const none: Notes = { error: '' };
// one text for all fields that show the notes of a project.
const useAll = create<Record<string, Notes | undefined>>()(() => ({}));
const fields = new Map<string, number>();
const written = new Map<string, string>();
const saves = new Map<string, Promise<boolean>>();

const put = (id: string, change: Partial<Notes>) => useAll.setState(all => ({ [id]: { ...none, ...all[id], ...change } }));
const forget = (id: string) => { if (useAll.getState()[id]) useAll.setState({ [id]: undefined }); };
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

async function read(id: string) {
  const wanted = () => !!fields.get(id) && useAll.getState()[id]?.text === undefined;
  try {
    // what was typed last is stored first.
    await saves.get(id);
    const notes = (await getContext(id))?.notes ?? '';
    if (!wanted()) return;
    const kept = keptMarks(id);
    written.set(id, kept?.changes.notes?.seen ?? notes);
    put(id, { text: notes, error: kept?.changes.notes ? kept.issue.message : '' });
  } catch (error) {
    if (wanted()) put(id, { error: reason(error) });
  }
}

// after a client of the page wrote them. a text that could not be saved stays.
export async function rereadNotes(id: string) {
  await saves.get(id);
  if (useAll.getState()[id]?.error) return;
  forget(id);
  if (fields.get(id)) await read(id);
}

// a later save took a text that had no room.
onKeptMarks((id, saved) => {
  if (!saved?.notes) return;
  const { text } = saved.notes;
  written.set(id, text);
  if (useAll.getState()[id]?.text === text) put(id, { error: '' });
});

// what had no room is given up, and the fields show what is stored.
export async function dropMarks(id: string) {
  await saves.get(id);
  setKeptMarks(id);
  forget(id);
  if (fields.get(id)) await read(id);
}

// a closed file takes its text along.
useTabStore.subscribe(({ tabs }, before) => {
  if (tabs !== before.tabs) for (const { id } of before.tabs) if (!tabs.some(tab => tab.id === id)) forget(id);
});

// a private project keeps its notes only as long as it is open.
export function useNotes(id: string, temporary: boolean) {
  const { text, error } = useAll(all => all[id]) ?? none;

  useEffect(() => {
    if (temporary) return;
    fields.set(id, (fields.get(id) ?? 0) + 1);
    if (useAll.getState()[id]?.text === undefined) void read(id);
    return () => {
      const left = fields.get(id)! - 1;
      fields.set(id, left);
      // behind another file the text stays, it may be one that could not be saved.
      if (!left && useTabStore.getState().activeTabId === id) forget(id);
    };
  }, [id, temporary]);

  // every change is saved, one after another. a failed one is part of the next. tells whether it is saved.
  const change = (next: string): Promise<boolean> => {
    put(id, { text: next });
    if (temporary) return Promise.resolve(true);
    const told = (error: string) => { if (useAll.getState()[id]) put(id, { error }); };
    const saving = (saves.get(id) ?? Promise.resolve()).then(async () => {
      await keepMarks(id, { notes: { text: next, seen: written.get(id) ?? '' } });
      const kept = keptMarks(id);
      if (kept) throw new Error(kept.issue.message);
      written.set(id, next);
      told('');
      return true;
    }).catch(failure => {
      told('The last change is not saved. ' + reason(failure));
      if (!fields.get(id)) toast.error('The notes are not saved. ' + reason(failure));
      return false;
    });
    saves.set(id, saving);
    return saving;
  };
  return { text: temporary ? text ?? '' : text, error, change };
}
