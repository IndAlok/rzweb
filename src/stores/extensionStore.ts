import { create, createStore, type StateCreator } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Extension } from '@/lib/extensions';
import { flag, isText, rowsOf, siteStorage, soundMerge } from './siteStorage';

export interface KnownExtension extends Pick<Extension, 'name' | 'version' | 'access'> {
  // of every text that was allowed.
  hashes: string[];
  on: boolean;
}

interface ExtensionState {
  enabled: boolean;
  known: KnownExtension[];
  setEnabled: (enabled: boolean) => void;
  allow: (extension: Extension, hash: string) => void;
  turn: (name: string, on: boolean) => void;
  forget: (name: string) => void;
}

const initialize: StateCreator<ExtensionState> = (set, get) => ({
  enabled: true,
  known: [],
  setEnabled: enabled => set({ enabled }),
  allow: ({ name, version, access }, hash) => {
    const { known } = get();
    const hashes = known.find(item => item.name === name)?.hashes ?? [];
    set({ known: [...known.filter(item => item.name !== name), { name, version, access, hashes: [...hashes, hash], on: true }] });
  },
  turn: (name, on) => set({ known: get().known.map(item => item.name === name ? { ...item, on } : item) }),
  forget: name => set({ known: get().known.filter(item => item.name !== name) }),
});

export const createTemporaryExtensions = () => createStore(initialize);

const isKnown = (row: object): row is KnownExtension => {
  const { name, version, access, hashes, on } = row as Partial<KnownExtension>;
  return isText(name) && isText(version) && [access, hashes].every(list => Array.isArray(list) && list.every(isText)) && typeof on === 'boolean';
};

const STORAGE_KEY = 'rzweb-extensions';

export const useExtensionStore = create<ExtensionState>()(persist(initialize, {
  name: STORAGE_KEY, storage: siteStorage(),
  merge: soundMerge<ExtensionState>({
    enabled: flag,
    // one that is not known any more asks again.
    known: rowsOf(row => isKnown(row) ? row : undefined),
  }),
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === STORAGE_KEY) void useExtensionStore.persist.rehydrate();
  });
}
