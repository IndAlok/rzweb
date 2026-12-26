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
  // the key stays on this device, readable for everyone who uses this browser.
  keep: boolean;
  // openrouter gave the key for this visit. its terms let no page store it.
  signedIn: boolean;
  // hosts for which the person has read what is sent.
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

// a key only stays in memory, unless the person wants it kept.
export const useSetup = create<SetupState>()(persist(() => nothing, {
  name: 'rzweb-assistant', version: 1, storage: siteStorage<Partial<SetupState>>(),
  partialize: ({ key, keep, signedIn, ...rest }) => ({ ...rest, keep, ...keep && !signedIn ? { key } : {} }),
  // a key in memory belongs to the provider it was typed for.
  merge: (stored, { provider, address, key, signedIn }) => {
    const next = sound(stored, nothing);
    return next.key || next.provider !== provider || next.address !== address ? next : { ...next, key, signedIn };
  },
}));

// what another window forgets or stops to keep must not come back from this one.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === 'rzweb-assistant') void useSetup.persist.rehydrate();
  });
}

export const chooseProvider = (provider: ProviderId) => useSetup.setState(({ told }) => ({ ...nothing, told, provider, address: providers[provider].address }));

export const forgetProvider = () => useSetup.setState(({ told }) => ({ ...nothing, told }));

// null while something is missing.
export function setupOf({ provider, address, key, workspace, model }: SetupState): Setup | null {
  if (!provider || !address || !model || (providers[provider].key === 'needed' && !key)) return null;
  return { provider, address, key, model, ...workspace ? { workspace } : {} };
}
