import type { IDBPDatabase } from 'idb';
import { runningJobs } from './jobLock';
import { isStorageRefused, sharedDatabase } from './transaction';
import { cardKey, isCard, soundContext } from './soundRecord';
import { takeOver } from './takeOver';
import type { RzwebContext } from '../context/types';

export interface ProjectCard {
  opened?: number;
  format?: string[];
  // per column: dominant kind (index into KINDS) and fill from 0 to 255.
  kinds?: Uint8Array;
  levels?: Uint8Array;
  functions?: number;
  edits?: number | null;
}

export interface StoredContext extends Omit<RzwebContext, never> {
  id: string;
}

const stores = (db: IDBPDatabase) => {
  if (!db.objectStoreNames.contains('artifacts')) {
    db.createObjectStore('artifacts', { keyPath: 'hash' });
  }
  if (!db.objectStoreNames.contains('contexts')) {
    const contexts = db.createObjectStore('contexts', { keyPath: 'id' });
    contexts.createIndex('artifactHash', 'artifactHash');
    contexts.createIndex('updatedAt', 'updatedAt');
  }
  if (!db.objectStoreNames.contains('revisions')) {
    const revisions = db.createObjectStore('revisions', { keyPath: 'id' });
    revisions.createIndex('contextId', 'contextId');
  }
  if (!db.objectStoreNames.contains('analysisIndex')) {
    db.createObjectStore('analysisIndex', { keyPath: 'contextId' });
  }
};
const open = sharedDatabase('rzweb-projects', 1, (db) => {
  stores(db);
  db.createObjectStore('earlier', { keyPath: 'id' });
});
// the database of rizin 0.9.1 releases. they open only version 1 and delete projects over 200 mib,
// so it is left as they had it. preview builds made it version 2.
export const openEarlier = sharedDatabase('rzweb-contexts', undefined, stores);

export interface Taken { id: string; as: string; head: string | null; updatedAt: number }

let looked: Promise<string> | undefined;
// imports what an earlier release saved since last time, and reports failures.
export const takeEarlier = () => (looked = look());
async function look(): Promise<string> {
  try {
    const [old, db] = await Promise.all([openEarlier(), open()]);
    if (!old.objectStoreNames.contains('contexts')) return '';
    const [rows, taken, here]: [StoredContext[], Taken[], IDBValidKey[]] = await Promise.all([old.getAll('contexts'), db.getAll('earlier'), db.getAllKeys('contexts')]);
    const marks = new Map(taken.map(mark => [mark.id, mark]));
    const known = ({ id, updatedAt }: StoredContext) => Object.is(marks.get(id)?.updatedAt, updatedAt) && here.includes(marks.get(id)!.as);
    if (old.version === 1 && rows.every(known)) return '';
    return await takeOver(old, db);
  } catch (error) {
    return isStorageRefused(error) ? '' : 'Projects of an earlier RzWeb could not be read. ' + (error instanceof Error ? error.message : String(error));
  }
}

export const getDB = async () => {
  // imported before workers, as safari can hang these reads there.
  if (!('WorkerGlobalScope' in globalThis)) await (looked ?? takeEarlier());
  return open();
};

export const storageRefused = (): Promise<boolean> => getDB().then(() => false, isStorageRefused);

// a job without a worker ended with it, unless a result arrived.
export async function settleJobs(contexts: RzwebContext[]): Promise<RzwebContext[]> {
  const jobs = contexts.filter(ctx => ctx.job === 'analyzing').map(ctx => ctx.analysisJobId ?? '');
  if (!jobs.length) return contexts;
  const running = await runningJobs(jobs);
  const db = await getDB();
  return Promise.all(contexts.map(async (ctx) => {
    if (ctx.job !== 'analyzing' || running.has(ctx.analysisJobId ?? '')) return ctx;
    const now = soundContext(await db.get('contexts', ctx.id) as StoredContext | undefined);
    return now && (now.job !== 'analyzing' || now.analysisJobId !== ctx.analysisJobId) ? now : {
      ...ctx, job: 'failed' as const,
      jobDetail: `Analysis ended unexpectedly${ctx.jobDetail ? ' during ' + ctx.jobDetail : ''}.`,
    };
  }));
}

export async function listContexts(): Promise<RzwebContext[]> {
  const db = await getDB();
  const all = (await db.getAll('contexts') as StoredContext[]).map(soundContext);
  return settleJobs(all.sort((a, b) => b.updatedAt - a.updatedAt));
}

export async function getContext(id: string): Promise<RzwebContext | undefined> {
  const db = await getDB();
  return soundContext(await db.get('contexts', id) as RzwebContext | undefined);
}

export const hasArtifact = async (hash: string) => await (await getDB()).getKey('artifacts', hash) !== undefined;

export async function readCards(): Promise<Map<string, ProjectCard>> {
  const rows = await (await getDB()).getAll('analysisIndex', IDBKeyRange.bound(cardKey(''), 'card;'));
  return new Map(rows.filter(isCard).map(({ contextId, ...card }) => [contextId.slice(cardKey('').length), card]));
}
