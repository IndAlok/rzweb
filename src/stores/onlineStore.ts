import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { MadeLink } from '@/lib/server/sharing';

interface OnlineState {
  // the key is the account on the online server.
  key: string | null;
  // links that this browser made and can delete.
  links: MadeLink[];
  setKey: (key: string | null) => void;
  addLink: (link: MadeLink) => void;
  dropLink: (id: string) => void;
}

const STORAGE_KEY = 'rzweb-online';

const current = (links: MadeLink[]) => links.filter(({ until }) => Date.parse(until) > Date.now());

export const useOnlineStore = create<OnlineState>()(persist((set, get) => {
  // another window may have changed the list since this one read it.
  const change = (next: (state: OnlineState) => Partial<OnlineState>) => {
    void useOnlineStore.persist.rehydrate();
    const before = get();
    try {
      set(next(before));
    } catch (error) {
      // persist sets the state before it writes.
      try { set(before); } catch { /* the stored one is still the old one. */ }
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
  partialize: ({ key, links }) => ({ key, links }),
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === STORAGE_KEY) void useOnlineStore.persist.rehydrate();
  });
}
