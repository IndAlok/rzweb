import { createJSONStorage } from 'zustand/middleware';

export function keepsSettings() {
  try {
    return !!window.localStorage;
  } catch {
    return false;
  }
}

// a browser can refuse the storage of a site or have no room in it. what is lost then still counts in this window.
export const siteStorage = <S>(lost: (error: unknown) => void = () => undefined) => createJSONStorage<S>(() => ({
  getItem(name) {
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    try {
      window.localStorage.setItem(name, value);
    } catch (error) {
      lost(error);
    }
  },
  removeItem: name => window.localStorage.removeItem(name),
}));
