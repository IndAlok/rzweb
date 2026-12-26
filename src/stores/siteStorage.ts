import { createJSONStorage } from 'zustand/middleware';
import { toast } from '@/lib/toast';

export function keepsSettings() {
  try {
    return !!window.localStorage;
  } catch {
    return false;
  }
}

const notSaved = () => {
  // the settings say it themselves where the browser keeps none.
  if (keepsSettings()) toast.error('Settings not saved', {
    id: 'settings-not-saved',
    project: null,
    description: 'Browser storage is full. The change applies until you close this page.',
  });
};

// a browser can refuse the storage of a site or have no room in it. what is lost then still counts in this window.
export const siteStorage = <S>(lost: (error: unknown) => void = notSaved) => createJSONStorage<S>(() => ({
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

type Read<T> = (value: unknown) => T | undefined;
const only = <T>(check: (value: unknown) => boolean): Read<T> => value => check(value) ? value as T : undefined;
export const isText = (value: unknown): value is string => typeof value === 'string';
export const text: Read<string> = only(isText);
export const flag: Read<boolean> = only(value => typeof value === 'boolean');
export const within = (min: number, max: number): Read<number> => only(value => Number.isInteger(value) && Number(value) >= min && Number(value) <= max);
export const oneOf = <T>(values: readonly T[]): Read<T> => only(value => values.includes(value as T));
export const recordOf = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
export const rowsOf = <T>(read: (row: Record<string, unknown>, index: number) => T | undefined): Read<T[]> => value =>
  Array.isArray(value) ? value.map((row, index) => read(recordOf(row), index)).filter(row => row !== undefined) as T[] : undefined;
export const valuesOf = <T>(read: Read<T>): Read<Record<string, T>> => value => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, read(inner)]).filter(([, inner]) => inner !== undefined)) as Record<string, T> : undefined;

// what the browser kept can be damaged. a value of the wrong kind is left out, the one of now stays.
export const soundMerge = <S extends object>(reads: { [K in keyof S]?: Read<S[K]> }) => (stored: unknown, current: S): S => {
  const found = recordOf(stored);
  const sound = Object.entries(reads).map(([key, read]) => [key, (read as Read<unknown>)(found[key])]).filter(([, value]) => value !== undefined);
  return { ...current, ...Object.fromEntries(sound) as Partial<S> };
};
