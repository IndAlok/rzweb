import { runningJobs } from './jobLock';
import { isStorageRefused, sharedDatabase } from './transaction';
import { isCard, soundContext } from './soundRecord';
import type { RzwebContext } from '../context/types';

// what the start page shows of the saved projects. contextStore does everything else with them, and is loaded later.

const DB_NAME = 'rzweb-contexts';
// earlier builds open version 1. they would drop snapshots and edited bytes that they do not know.
const DB_VERSION = 2;

export const cardKey = (id: string) => 'card:' + id;

// what the library shows of a project beside its record. it is made again when it is lost.
export interface ProjectCard {
  // the last time that it was opened.
  opened?: number;
  // what the first bytes say: format, processor, kind.
  format?: string[];
  // the file in a few columns: what most of each is, as an index into KINDS, and how full it is, 0 to 255.
  kinds?: Uint8Array;
  levels?: Uint8Array;
  functions?: number;
  // null for changed bytes without a list of the changes.
  edits?: number | null;
}

export interface StoredContext extends Omit<RzwebContext, never> {
  id: string;
}

export const getDB = sharedDatabase(DB_NAME, DB_VERSION, (db) => {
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
});

export const storageRefused = (): Promise<boolean> => getDB().then(() => false, isStorageRefused);

// a job that no worker runs any more ended with its worker, unless its result came in since.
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
