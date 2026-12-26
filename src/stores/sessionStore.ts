import { create, createStore, type StateCreator } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Companion } from './tabStore';

const MAX_HISTORY_SIZE = 1000;
const PERSISTED_HISTORY_SIZE = 100;

interface SessionState {
  commandHistory: string[];
  addToHistory: (command: string) => void;
  clearHistory: () => void;
  // what the second pane showed last.
  pane?: Companion;
}

const initialize: StateCreator<SessionState> = (set) => ({
  commandHistory: [],

  addToHistory: (command) => {
    if (!command.trim()) return;
    set((state) => {
      const filtered = state.commandHistory.filter((c) => c !== command);
      return { commandHistory: [command, ...filtered].slice(0, MAX_HISTORY_SIZE) };
    });
  },

  clearHistory: () => set({ commandHistory: [] }),
});

export const createTemporarySession = () => createStore(initialize);

const STORAGE_KEY = 'rzweb-sessions';

const savedSession = (name: string) => {
  // what the browser refused to store, newest first.
  let unsaved: string[] = [];
  return persist<SessionState, [], [], Pick<SessionState, 'commandHistory' | 'pane'>>(
    (set, get, api) => {
      const { addToHistory, ...state } = initialize(set, get, api);
      return {
        ...state,
        addToHistory: (command) => {
          // another window may have added commands since this one read them.
          void (api as Partial<Pick<typeof api, 'persist'>>).persist?.rehydrate();
          unsaved = [command, ...unsaved];
          addToHistory(command);
          unsaved = [];
        },
      };
    },
    {
      name,
      partialize: (state) => ({
        commandHistory: state.commandHistory.slice(0, PERSISTED_HISTORY_SIZE),
        pane: state.pane,
      }),
      merge: (saved, current) => ({
        ...current,
        pane: (saved as SessionState | undefined)?.pane,
        commandHistory: [
          ...new Set([...unsaved, ...((saved as SessionState | undefined)?.commandHistory ?? []), ...current.commandHistory]),
        ],
      }),
    },
  );
};

export const useSessionStore = create<SessionState>()(savedSession(STORAGE_KEY));

const createProjectSession = (id: string) => createStore<SessionState>()(savedSession(STORAGE_KEY + ':' + id));

// kept while the page is open, as a list can hold commands that were not stored.
const projects = new Map<string, ReturnType<typeof createProjectSession>>();

export function projectSession(id: string) {
  let session = projects.get(id);
  if (session) void session.persist?.rehydrate();
  else projects.set(id, session = createProjectSession(id));
  return session;
}

export function forgetProjectSession(id: string) {
  // there is no persist part when the browser refuses storage.
  projectSession(id).persist?.clearStorage();
  projects.delete(id);
}
