import { sharedDatabase } from '../rizin/transaction';
import { joined, type Talk } from './talk';

// conversations have a database of their own, so no export, backup or snapshot of a project can hold one.
const getDB = sharedDatabase('rzweb-assistant', 1, db => {
  db.createObjectStore('talks', { keyPath: 'id' }).createIndex('project', 'project');
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const texts = (...values: unknown[]) => values.every(value => typeof value === 'string');
const list = (rows: unknown, check: (row: Any) => boolean) => Array.isArray(rows) && rows.every(check);
const isTurn = (turn: Any) => turn?.role === 'results' ? list(turn.results, result => texts(result?.id, result?.name, result?.text))
  : turn?.role === 'assistant' && texts(turn.text) && list(turn.calls, call => texts(call?.id, call?.name, call?.text));

// a record can be damaged in the browser. the view cannot show such a conversation, and no provider takes it.
export const isTalk = (talk: Any): talk is Talk => Number.isFinite(talk?.began) && texts(talk.system) && list(talk.tools, tool => texts(tool?.name, tool?.description)) && talk.questions?.length > 0
  && list(talk.questions, question => texts(question?.text, question?.to?.name, question?.to?.host, question?.to?.model) && Number.isFinite(question.at)
    && list(question.turns, isTurn) && list(question.steps, step => texts(step?.state) && (!step.change || texts(step.change.text)))
    && [question.usage?.input, question.usage?.cached, question.usage?.output].every(Number.isFinite)
    && (!question.problem || texts(question.problem.message)));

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
  await tx.store.put({ ...isTalk(stored) ? joined(talk, stored) : talk, project });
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
