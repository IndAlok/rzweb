import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MadeLink } from '@/lib/server/sharing';
import { isText, rowsOf, soundMerge, text } from './siteStorage';

interface OnlineState {
  key: string | null;
  links: MadeLink[];
  setKey: (key: string | null) => void;
  addLink: (link: MadeLink) => void;
  dropLink: (id: string) => void;
}

const STORAGE_KEY = 'rzweb-online';

const current = (links: MadeLink[]) => links.filter(({ until }) => Date.parse(until) > Date.now());

export const useOnlineStore = create<OnlineState>()(persist((set, get) => {
  // reread, as another window may have changed the list.
  const change = (next: (state: OnlineState) => Partial<OnlineState>) => {
    void useOnlineStore.persist.rehydrate();
    const before = get();
    try {
      set(next(before));
    } catch (error) {
      try { set(before); } catch { /* storage still holds the old one. */ }
      throw error;
    }
  };
  return {
    key: null,
    links: [],
    setKey: key => change(() => ({ key })),
    addLink: link => change(({ links }) => ({ links: [link, ...current(links)] })),
    dropLink: id => change(({ links }) => ({ links: current(links).filter(link => link.id !== id) })),
  };
}, {
  name: STORAGE_KEY,
  merge: soundMerge<OnlineState>({
    key: value => value === null ? null : text(value),
    // nameless links can still be deleted.
    links: rowsOf(({ id, remove, name, until }) => isText(id) && isText(remove) && isText(until) && !Number.isNaN(Date.parse(until))
      ? { id, remove, until, name: text(name) ?? 'Project without a name' } : undefined),
  }),
  partialize: ({ key, links }) => ({ key, links }),
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === STORAGE_KEY) void useOnlineStore.persist.rehydrate();
  });
}
