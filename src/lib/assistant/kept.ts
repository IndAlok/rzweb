import { sharedDatabase } from '../rizin/transaction';
import { joined, type Talk } from './talk';

// conversations have a database of their own, so no export, backup or snapshot of a project can hold one.
const getDB = sharedDatabase('rzweb-assistant', 1, db => {
  db.createObjectStore('talks', { keyPath: 'id' }).createIndex('project', 'project');
});

// the last one that began comes first.
export async function talksOf(project: string): Promise<Talk[]> {
  const found: (Talk & { project: string })[] = await (await getDB()).getAllFromIndex('talks', 'project', project);
  return found.map(({ project: _, ...talk }) => talk).sort((a, b) => b.began - a.began);
}

// undefined when it was deleted.
export async function readTalk(id: string): Promise<Talk | undefined> {
  return (await getDB()).get('talks', id);
}

// what another window has added stays.
export async function saveTalk(project: string, talk: Talk): Promise<void> {
  const tx = (await getDB()).transaction('talks', 'readwrite');
  const stored: Talk | undefined = await tx.store.get(talk.id);
  await tx.store.put({ ...stored ? joined(talk, stored) : talk, project });
  await tx.done;
}

export async function removeTalk(id: string): Promise<void> {
  await (await getDB()).delete('talks', id);
}

export async function removeTalksOf(project: string): Promise<void> {
  const tx = (await getDB()).transaction('talks', 'readwrite');
  for (const key of await tx.store.index('project').getAllKeys(project)) await tx.store.delete(key);
  await tx.done;
}
