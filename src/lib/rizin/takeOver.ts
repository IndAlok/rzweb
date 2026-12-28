import { deleteDB, type IDBPDatabase } from 'idb';
import { projectName } from '../../../mcp/src/names';
import type { StoredContext, Taken } from './contextList';
import { cardKey, LIMITS, logKey } from './soundRecord';
import { atomicRemoval, atomicWrite } from './transaction';

export const STORES = ['contexts', 'revisions', 'analysisIndex', 'artifacts'];
const same = (mark: Taken | undefined, row: StoredContext) => !!mark && Object.is(mark.updatedAt, row.updatedAt);

async function removeOld(old: IDBPDatabase, { id, updatedAt }: Taken) {
  await atomicRemoval(() => old.transaction(STORES, 'readwrite'), async tx => {
    const contexts = tx.objectStore('contexts');
    const row: StoredContext | undefined = await contexts.get(id);
    if (!row || !Object.is(row.updatedAt, updatedAt)) return;
    const revisions = tx.objectStore('revisions');
    for (const key of await revisions.index('contextId').getAllKeys(id)) await revisions.delete(key);
    await tx.objectStore('analysisIndex').delete(id);
    await contexts.delete(id);
    if (!(await contexts.getAll() as StoredContext[]).some(({ artifactHash }) => artifactHash === row.artifactHash)) await tx.objectStore('artifacts').delete(row.artifactHash);
  });
}

async function take(row: StoredContext, old: IDBPDatabase, db: IDBPDatabase) {
  const { id, currentRevisionId: head, updatedAt } = row;
  const mark: Taken | undefined = await db.get('earlier', id);
  if (same(mark, row)) {
    if (await db.getKey('contexts', mark!.as) === undefined) {
      await removeOld(old, mark!);
      await db.delete('earlier', id);
    }
    return;
  }
  const revisions = await old.getAllFromIndex('revisions', 'contextId', id);
  const notes = old.version > 1 ? await Promise.all(['debug:' + id, logKey(id), cardKey(id)].map(key => old.get('analysisIndex', key))) : [];
  const file = await db.getKey('artifacts', row.artifactHash) === undefined && await old.get('artifacts', row.artifactHash);
  await atomicWrite(() => db.transaction([...STORES, 'earlier'], 'readwrite'), async tx => {
    const contexts = tx.objectStore('contexts');
    const index = tx.objectStore('analysisIndex');
    const known: Taken | undefined = await tx.objectStore('earlier').get(id);
    if (same(known, row)) return;
    const before: StoredContext | undefined = await contexts.get(known?.as ?? id);
    // a second copy gets its own revision ids.
    const naming = (as: string) => (key: string | null | undefined) => key && as !== id ? as + ':' + key : key;
    let as = before?.id ?? id;
    let added = revisions;
    if (!before) await contexts.put(row);
    else if (before.currentRevisionId === naming(as)(head)) added = [];
    else if (known && before.currentRevisionId === naming(as)(known.head)) {
      const rows = new Map(revisions.map(revision => [revision.id, revision]));
      added = [];
      for (let next = rows.get(head); next && next.id !== known.head && !added.includes(next); next = rows.get(next.parentId)) added.push(next);
      await contexts.put({ ...before, currentRevisionId: naming(as)(head), updatedAt });
      await index.delete(cardKey(as));
    } else {
      as = crypto.randomUUID();
      await contexts.put({ ...row, id: as, name: row.name + ' (earlier RzWeb)', currentRevisionId: naming(as)(head) });
    }
    const named = naming(as);
    for (const revision of added) await tx.objectStore('revisions').put({ ...revision, id: named(revision.id), contextId: as, parentId: named(revision.parentId) });
    if (!before || as !== before.id) for (const note of notes) if (note) await index.put({ ...note, contextId: note.contextId.replace(id, as) });
    if (file) await tx.objectStore('artifacts').put(file);
    await tx.objectStore('earlier').put({ id, as, head, updatedAt } satisfies Taken);
  });
}

// per project, so one without room does not block others.
export async function takeOver(old: IDBPDatabase, db: IDBPDatabase): Promise<string> {
  const run = async () => {
    // only preview builds store these.
    if (old.version > 1) for (const key of await old.getAllKeys('artifacts')) {
      if (await db.getKey('artifacts', key) !== undefined) continue;
      const file = await old.get('artifacts', key);
      await atomicWrite(() => db.transaction('artifacts', 'readwrite'), tx => tx.store.put(file));
    }
    const failed: string[] = [];
    let reason = '';
    for (const id of await old.getAllKeys('contexts')) {
      const row: StoredContext | undefined = await old.get('contexts', id);
      if (!row) continue;
      try {
        await take(row, old, db);
      } catch (error) {
        failed.push(projectName(row.name));
        reason = error instanceof Error ? error.message : String(error);
      }
    }
    if (failed.length) return `${failed.length === 1 ? 'This project of an earlier RzWeb is' : 'These projects of an earlier RzWeb are'} not in the library yet: ${failed.join(', ')}. ${reason}`;
    if (old.version > 1) await leavePreview(old, db);
    return '';
  };
  return navigator.locks ? navigator.locks.request('rzweb-earlier', { mode: 'exclusive' }, run) as Promise<string> : run();
}

// no release opens the preview version, so delete it once all is moved.
async function leavePreview(old: IDBPDatabase, db: IDBPDatabase) {
  const limits = await old.get('analysisIndex', LIMITS);
  if (limits && !await db.get('analysisIndex', LIMITS)) await db.put('analysisIndex', limits);
  const marks = new Map((await db.getAll('earlier') as Taken[]).map(mark => [mark.id, mark]));
  if (!(await old.getAll('contexts') as StoredContext[]).every(row => same(marks.get(row.id), row))) return;
  await deleteDB(old.name);
  await db.clear('earlier');
}

