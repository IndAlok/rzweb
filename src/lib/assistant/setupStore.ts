import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { siteStorage } from '@/stores/siteStorage';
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
  // hosts for which the person has read what is sent.
  told: string[];
}

const nothing: SetupState = { provider: null, address: '', key: '', workspace: '', model: null, keep: false, told: [] };

// a key only stays in memory, unless the person wants it kept.
export const useSetup = create<SetupState>()(persist(() => nothing, {
  name: 'rzweb-assistant', version: 1, storage: siteStorage<Partial<SetupState>>(),
  partialize: ({ key, keep, ...rest }) => ({ ...rest, keep, ...keep ? { key } : {} }),
}));

export const chooseProvider = (provider: ProviderId) => useSetup.setState(({ told }) => ({ ...nothing, told, provider, address: providers[provider].address }));

export const forgetProvider = () => useSetup.setState(({ told }) => ({ ...nothing, told }));

// null while something is missing.
export function setupOf({ provider, address, key, workspace, model }: SetupState): Setup | null {
  if (!provider || !address || !model || (providers[provider].key === 'needed' && !key)) return null;
  return { provider, address, key, model, ...workspace ? { workspace } : {} };
}
