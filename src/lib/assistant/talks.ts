import { create } from 'zustand';
import type { ToolAnswer } from '../../../mcp/src/reply';
import { useTabStore } from '@/stores/tabStore';
import type { ListedTool } from '../rizin/toolHost';
import type { Pause } from './ask';
import { removeTalk, saveTalk, talksOf } from './kept';
import { answer, newTalk, settled, withQuestion, type Talk } from './talk';
import type { Setup } from './types';

// the engine of an open tab.
export interface Program {
  listTools(): Promise<ListedTool[]>;
  callTool(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolAnswer>;
}

export interface Talks {
  // undefined while they are read.
  list?: Talk[];
  // none for a conversation that has not begun.
  current?: string;
  running?: { id?: string; stop(): void; waiting: Pause | null };
  // why the conversations could not be read or saved.
  error?: string;
}

const none: Talks = {};
// by project. they stay while the view is closed.
export const useTalks = create<Record<string, Talks | undefined>>()(() => ({}));
const of = (project: string) => useTalks.getState()[project] ?? none;
const put = (project: string, change: Partial<Talks>) => useTalks.setState(all => ({ [project]: { ...all[project], ...change } }));
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

const runs = new Map<string, Promise<void>>();
// words arrive faster than a page can draw them.
const DRAW = 50;

// a private tab is never stored.
export async function openTalks(project: string, temporary: boolean): Promise<void> {
  if (of(project).list) return;
  try {
    const list = temporary ? [] : (await talksOf(project)).map(settled);
    if (!of(project).list) put(project, { list, current: list[0]?.id, error: undefined });
  } catch (error) {
    if (!of(project).list) put(project, { list: [], error: `Earlier conversations could not be read: ${reason(error)}` });
  }
}

async function run(project: string, start: Talk, setup: Setup, program: Program, temporary: boolean, signal: AbortSignal): Promise<void> {
  let latest = start, saves = Promise.resolve(), timer: ReturnType<typeof setTimeout> | undefined;
  const draw = () => {
    clearTimeout(timer);
    timer = undefined;
    put(project, { list: of(project).list?.map(talk => talk.id === latest.id ? latest : talk) });
  };
  const save = () => {
    if (temporary) return;
    const talk = latest;
    saves = saves.then(() => saveTalk(project, talk)).then(() => put(project, { error: undefined }),
      error => put(project, { error: `This conversation could not be saved: ${reason(error)}` }));
  };
  const lastOf = ({ questions }: Talk) => questions[questions.length - 1];
  save();
  try {
    await answer(start, {
      setup, signal, call: (name, args) => program.callTool(name, args, signal),
      waiting: waiting => { const { running } = of(project); if (running) put(project, { running: { ...running, waiting } }); },
      update: talk => {
        const before = lastOf(latest), now = lastOf(talk);
        latest = talk;
        if (before.turns === now.turns && before.steps === now.steps && before.end === now.end) return void (timer ??= setTimeout(draw, DRAW));
        draw();
        if (before.turns !== now.turns || before.end !== now.end) save();
      },
    });
  } finally {
    draw();
    await saves;
  }
}

const currentOf = ({ list, current }: Talks) => list?.find(({ id }) => id === current);

function begin(project: string, setup: Setup, program: Program, temporary: boolean, next: (listed: ListedTool[]) => Talk): Promise<void> {
  if (runs.has(project)) return Promise.resolve();
  const control = new AbortController();
  put(project, { running: { stop: () => control.abort(), waiting: null } });
  const running = (async () => {
    try {
      // also tells the tab which tools only read.
      const talk = next(await program.listTools());
      const { list = [], running: mine } = of(project);
      put(project, { current: talk.id, running: mine && { ...mine, id: talk.id }, list: list.some(({ id }) => id === talk.id) ? list : [talk, ...list] });
      await run(project, talk, setup, program, temporary, control.signal);
    } finally {
      runs.delete(project);
      put(project, { running: undefined });
    }
  })();
  runs.set(project, running);
  return running;
}

export const ask = (project: string, text: string, setup: Setup, program: Program, temporary: boolean) =>
  begin(project, setup, program, temporary, listed => withQuestion(currentOf(of(project)) ?? newTalk(listed, setup), text, setup));

// asks the last question again, or lets it go on after a stop or many rounds.
export function goOn(project: string, setup: Setup, program: Program, temporary: boolean): Promise<void> {
  const talk = currentOf(of(project));
  return talk ? begin(project, setup, program, temporary, () => talk) : Promise.resolve();
}

export const stop = (project: string) => of(project).running?.stop();
export const choose = (project: string, current?: string) => put(project, { current });

export async function remove(project: string, id: string): Promise<void> {
  if (of(project).running?.id === id) {
    stop(project);
    await runs.get(project)?.catch(() => {});
  }
  await removeTalk(id);
  const list = of(project).list?.filter(talk => talk.id !== id);
  put(project, { list, current: of(project).current === id ? undefined : of(project).current });
}

// a closed file asks nothing more.
useTabStore.subscribe(({ tabs }, before) => {
  if (tabs === before.tabs) return;
  for (const { id } of before.tabs) if (useTalks.getState()[id] && !tabs.some(tab => tab.id === id)) {
    stop(id);
    void (runs.get(id) ?? Promise.resolve()).catch(() => {}).then(() => { if (!useTabStore.getState().tabs.some(tab => tab.id === id)) useTalks.setState({ [id]: undefined }); });
  }
});
