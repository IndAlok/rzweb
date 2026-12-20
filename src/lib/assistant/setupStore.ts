import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { flag, isText, recordOf, siteStorage, soundMerge, text } from '@/stores/siteStorage';
import { providers } from './providers';
import type { Model, ProviderId, Setup } from './types';

interface SetupState {
  provider: ProviderId | null;
  address: string;
  key: string;
  workspace: string;
  model: Model | null;
  keep: boolean;
  // openrouter's terms forbid storing the key it gave for this visit.
  signedIn: boolean;
  told: string[];
}

const nothing: SetupState = { provider: null, address: '', key: '', workspace: '', model: null, keep: false, signedIn: false, told: [] };

const count = (value: unknown) => typeof value === 'number' && value >= 0 ? value : undefined;
const sound = soundMerge<SetupState>({
  provider: value => isText(value) && Object.prototype.hasOwnProperty.call(providers, value) ? value as ProviderId : undefined,
  address: text, key: text, workspace: text, keep: flag, told: value => Array.isArray(value) ? value.filter(isText) : undefined,
  model: value => {
    const { id, name, context, largestAnswer, tools } = recordOf(value);
    return isText(id) && isText(name) ? { id, name, context: count(context), largestAnswer: count(largestAnswer), tools: flag(tools) } : undefined;
  },
});

// keys stay in memory unless kept on request.
export const useSetup = create<SetupState>()(persist(() => nothing, {
  name: 'rzweb-assistant', version: 1, storage: siteStorage<Partial<SetupState>>(),
  partialize: ({ key, keep, signedIn, ...rest }) => ({ ...rest, keep, ...keep && !signedIn ? { key } : {} }),
  // a key in memory belongs to its provider.
  merge: (stored, { provider, address, key, signedIn }) => {
    const next = sound(stored, nothing);
    return next.key || next.provider !== provider || next.address !== address ? next : { ...next, key, signedIn };
  },
}));

// another window's forget must not be undone here.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === 'rzweb-assistant') void useSetup.persist.rehydrate();
  });
}

export const chooseProvider = (provider: ProviderId) => useSetup.setState(({ told }) => ({ ...nothing, told, provider, address: providers[provider].address }));

export const forgetProvider = () => useSetup.setState(({ told }) => ({ ...nothing, told }));

export function setupOf({ provider, address, key, workspace, model }: SetupState): Setup | null {
  if (!provider || !address || !model || (providers[provider].key === 'needed' && !key)) return null;
  return { provider, address, key, model, ...workspace ? { workspace } : {} };
}
