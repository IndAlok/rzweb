import { create, createStore, type StateCreator } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Place } from '@/lib/rizin/navigation';
import type { Companion } from './tabStore';

const MAX_HISTORY_SIZE = 1000;
const PERSISTED_HISTORY_SIZE = 100;

interface SessionState {
  commandHistory: string[];
  addToHistory: (command: string) => void;
  clearHistory: () => void;
  pane?: Companion;
  screen?: SavedScreen;
}

// read from browser storage, so validated before use.
export interface SavedScreen {
  main?: Partial<Place>;
  second?: Partial<Place>;
  pinnedOffset?: number;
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
  // what storage refused, newest first.
  let unsaved: string[] = [];
  return persist<SessionState, [], [], Pick<SessionState, 'commandHistory' | 'pane' | 'screen'>>(
    (set, get, api) => {
      const { addToHistory, ...state } = initialize(set, get, api);
      return {
        ...state,
        addToHistory: (command) => {
          // reread, as other windows add commands.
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
        screen: state.screen,
      }),
      merge: (saved, current) => ({
        ...current,
        pane: (saved as SessionState | undefined)?.pane,
        screen: (saved as SessionState | undefined)?.screen,
        commandHistory: [
          ...new Set([...unsaved, ...((saved as SessionState | undefined)?.commandHistory ?? []), ...current.commandHistory]),
        ],
      }),
    },
  );
};

export const useSessionStore = create<SessionState>()(savedSession(STORAGE_KEY));

const createProjectSession = (id: string) => createStore<SessionState>()(savedSession(STORAGE_KEY + ':' + id));

// kept in memory, as some commands may not be stored.
const projects = new Map<string, ReturnType<typeof createProjectSession>>();

export function projectSession(id: string) {
  let session = projects.get(id);
  if (session) void session.persist?.rehydrate();
  else projects.set(id, session = createProjectSession(id));
  return session;
}

export function forgetProjectSession(id: string) {
  // no persist when storage is refused.
  projectSession(id).persist?.clearStorage();
  projects.delete(id);
}
