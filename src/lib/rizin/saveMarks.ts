import { getContext, NotesChanged, saveMarks } from './contextStore';
import { joinMarks, keptMarks, setKeptMarks, type ProjectMarks } from './keptMarks';
import { isStorageFull } from './transaction';

let last: Promise<unknown> = Promise.resolve();

function named({ bookmarks, searches, notes }: ProjectMarks) {
  const names = [bookmarks && 'bookmarks', searches && 'saved searches', notes && 'notes'].filter(Boolean);
  const end = names.pop();
  return names.length ? names.join(', ') + ' and ' + end : end;
}

// saves with the marks that the browser refused before. what it refuses now is kept, and saveIssue of the project tells it.
export function keepMarks(id: string, change: ProjectMarks = {}) {
  const turn = last.then(async () => {
    const changes = joinMarks(keptMarks(id)?.changes, change);
    try {
      const saved = await saveMarks(id, changes);
      setKeptMarks(id, undefined, changes);
      return saved;
    } catch (error) {
      // the text of the other window stays. this one is only in copies, unless it is given up.
      if (error instanceof NotesChanged && keptMarks(id)?.changes.notes) {
        const { notes, ...others } = changes;
        await saveMarks(id, others);
        setKeptMarks(id, { changes: { notes }, issue: { kind: 'conflict', message: error.message } }, others);
      }
      if (!(error instanceof DOMException)) throw error;
      setKeptMarks(id, { changes, issue: isStorageFull(error)
        ? { kind: 'quota', message: `The browser has no space for the last change to your ${named(changes)}.` }
        : { kind: 'storage', message: `The last change to your ${named(changes)} is not saved. ${error.message}` } });
      const context = await getContext(id);
      if (!context) throw error;
      return context;
    }
  });
  last = turn.catch(() => undefined);
  return turn;
}
