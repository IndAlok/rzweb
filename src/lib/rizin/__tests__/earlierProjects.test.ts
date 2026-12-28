import 'fake-indexeddb/auto';
import { deleteDB, openDB } from 'idb';
import { afterEach, expect, it } from 'vitest';
import { commitRevision, createContext, deleteContext, getArtifact, getCurrentRzdb, getRevision, listContexts, listRevisionMeta } from '../contextStore';
import { takeEarlier } from '../contextList';
import { earlierBytes, removeEarlier } from '../earlierProjects';
import { computeFileHash } from '../analysisCache';
import { revisionName } from '../projectInfo';

const STORES = ['artifacts', 'contexts', 'revisions', 'analysisIndex'] as const;
const published = (version = 1) => openDB('rzweb-contexts', version, {
  upgrade(db) {
    if (db.objectStoreNames.length) return;
    db.createObjectStore('artifacts', { keyPath: 'hash' });
    const contexts = db.createObjectStore('contexts', { keyPath: 'id' });
    contexts.createIndex('artifactHash', 'artifactHash');
    contexts.createIndex('updatedAt', 'updatedAt');
    db.createObjectStore('revisions', { keyPath: 'id' }).createIndex('contextId', 'contextId');
    db.createObjectStore('analysisIndex', { keyPath: 'contextId' });
  },
});
let clock = 1000;
const text = (value: string) => new TextEncoder().encode(value);
async function save(id: string, state: string, version = 1) {
  const db = await published(version);
  const row = await db.get('contexts', id);
  const revision = { id: crypto.randomUUID(), contextId: id, parentId: row.currentRevisionId, reason: 'auto', createdAt: ++clock, rzdb: text(state) };
  await db.put('revisions', revision);
  await db.put('contexts', { ...row, currentRevisionId: revision.id, updatedAt: ++clock });
  db.close();
}
async function older(name: string, state: string, version = 1) {
  const data = text('file ' + name);
  const hash = await computeFileHash(data);
  const id = crypto.randomUUID();
  const db = await published(version);
  await db.put('artifacts', { hash, data, fileName: name, fileSize: data.length });
  await db.put('contexts', { id, name, artifactHash: hash, fileSize: data.length, currentRevisionId: null, job: 'idle', analysisDepth: 2, createdAt: ++clock, updatedAt: ++clock });
  db.close();
  await save(id, state, version);
  return id;
}
async function rows() {
  const db = await openDB('rzweb-contexts');
  const all = Object.fromEntries(await Promise.all(STORES.map(async store => [store, await db.getAll(store)] as const)));
  const { version } = db;
  db.close();
  return { version, ...all } as Record<(typeof STORES)[number], any[]> & { version: number };
}
const states = async () => Object.fromEntries(await Promise.all((await listContexts()).map(async ({ id, name }) =>
  [name, new TextDecoder().decode(await getCurrentRzdb(id))])));

afterEach(async () => {
  for (const { id } of await listContexts()) await deleteContext(id);
  await deleteDB('rzweb-contexts');
});

it('takes the projects of an earlier release over and leaves its database as it was', async () => {
  const id = await older('first', 'one');
  const before = await rows();
  expect(await takeEarlier()).toBe('');
  expect(await states()).toEqual({ first: 'one' });
  expect((await getArtifact((await listContexts())[0].artifactHash))?.data).toEqual(text('file first'));
  await commitRevision(id, text('here'), 'edits');
  await createContext({ name: 'new', data: text('new'), rzdb: text('new state') });
  await takeEarlier();
  expect(await states()).toEqual({ first: 'here', new: 'new state' });
  expect(await rows()).toEqual(before);
});

it('goes on with what the earlier release saved, and keeps both when both changed a project', async () => {
  const id = await older('ahead', 'one');
  const both = await older('both', 'one');
  await takeEarlier();
  await save(id, 'two');
  await save(id, 'three');
  await save(both, 'there');
  await commitRevision(both, text('here'), 'edits');
  await takeEarlier();
  expect(await states()).toEqual({ ahead: 'three', both: 'here', 'both (earlier RzWeb)': 'there' });
  expect(await listRevisionMeta(id)).toHaveLength(3);
  await save(both, 'there again');
  await takeEarlier();
  await takeEarlier();
  expect(await states()).toEqual({ ahead: 'three', both: 'here', 'both (earlier RzWeb)': 'there again' });
  const second = (await listContexts()).find(({ name }) => name.includes('earlier'))!;
  const history = await listRevisionMeta(second.id);
  expect(history).toHaveLength(3);
  expect((await getRevision(second.currentRevisionId!))?.parentId).toBe(history[1].id);
});

it('calls only the first of the saved visits the initial project', async () => {
  const id = (await createContext({ name: 'visits', data: text('visits'), rzdb: text('one') })).id;
  await commitRevision(id, text('two'), 'open');
  await commitRevision(id, text('three'), 'manual');
  expect((await listRevisionMeta(id)).map(revisionName)).toEqual(['Snapshot', 'Opened again', 'Initial project']);
});

it('removes a project from both, and only that one', async () => {
  const id = await older('gone', 'one');
  await older('stays', 'one');
  await takeEarlier();
  await deleteContext(id);
  await takeEarlier();
  expect(await states()).toEqual({ stays: 'one' });
  const left = await rows();
  expect([left.contexts.length, left.revisions.length, left.artifacts.length]).toEqual([1, 1, 1]);
});

it('names a project that finds no room, takes the others and tries again', async () => {
  const id = await older('large', 'one');
  await older('small', 'one');
  const { put } = IDBObjectStore.prototype;
  IDBObjectStore.prototype.put = function (value, ...rest) {
    if (value.contextId === id) throw new DOMException('Full', 'QuotaExceededError');
    return put.call(this, value, ...rest);
  };
  try {
    expect(await takeEarlier()).toMatch(/^This project of an earlier RzWeb is not in the library yet: large\. There is no room left/);
  } finally {
    IDBObjectStore.prototype.put = put;
  }
  expect(await states()).toEqual({ small: 'one' });
  expect(await takeEarlier()).toBe('');
  expect(await states()).toEqual({ large: 'one', small: 'one' });
});

it('empties the database that a preview build raised, so that the published page opens it again', async () => {
  const id = await older('preview', 'one', 2);
  const db = await published(2);
  await db.put('analysisIndex', { contextId: 'log:' + id, text: 'a line' });
  const log = await db.get('analysisIndex', 'log:' + id);
  db.close();
  expect(await takeEarlier()).toBe('');
  expect(await states()).toEqual({ preview: 'one' });
  const here = await openDB('rzweb-projects');
  expect(await here.get('analysisIndex', 'log:' + id)).toEqual(log);
  here.close();
  const again = await published();
  expect([again.version, await again.count('contexts')]).toEqual([1, 0]);
  again.close();
  await takeEarlier();
  expect(await states()).toEqual({ preview: 'one' });
});

it('says how much is kept for the earlier release, and removes it alone', async () => {
  await older('kept', 'state');
  await takeEarlier();
  expect(await earlierBytes()).toBe('file kept'.length + 'state'.length);
  await removeEarlier();
  expect(await earlierBytes()).toBe(0);
  expect(await states()).toEqual({ kept: 'state' });
});
