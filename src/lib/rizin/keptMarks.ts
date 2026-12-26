import { changeMarks, type MarkChanges } from '../../../mcp/src/savedMarks';
import type { RzwebContext } from '../context/types';
import type { SaveIssue } from './rizinProtocol';

// seen is the text that the writer of the notes replaces.
export interface ProjectMarks extends MarkChanges { notes?: { text: string; seen: string } }
export interface KeptMarks { changes: ProjectMarks; issue: SaveIssue }

// bookmarks, saved searches and notes that the browser had no room for. every reader and every copy of the project has them, until a save takes them.
const kept = new Map<string, KeptMarks>();
const callbacks = new Set<(id: string, saved?: ProjectMarks) => void>();

export const keptMarks = (id: string | null | undefined) => id ? kept.get(id) : undefined;

export function onKeptMarks(callback: (id: string, saved?: ProjectMarks) => void) {
  callbacks.add(callback);
  return () => { callbacks.delete(callback); };
}

// saved tells what is stored now and not only given up.
export function setKeptMarks(id: string, next?: KeptMarks, saved?: ProjectMarks) {
  if (!next && !kept.has(id)) return;
  if (next) kept.set(id, next);
  else kept.delete(id);
  for (const callback of callbacks) callback(id, saved);
}

const both = <Change>(first?: Change[], last?: Change[]) => first && last ? [...first, ...last] : first ?? last;

export const joinMarks = (first: ProjectMarks | undefined, last: ProjectMarks): ProjectMarks => ({
  bookmarks: both(first?.bookmarks, last.bookmarks),
  searches: both(first?.searches, last.searches),
  notes: last.notes ?? first?.notes,
});

export const applyMarks = <Context extends RzwebContext>(context: Context, changes: ProjectMarks): Context => (
  { ...context, ...changeMarks(context, changes), notes: changes.notes?.text ?? context.notes });

export function withKeptMarks<Context extends RzwebContext>(context: Context): Context {
  const own = kept.get(context.id);
  return own ? applyMarks(context, own.changes) : context;
}
