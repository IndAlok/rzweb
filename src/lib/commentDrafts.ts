import { createStore, type StoreApi } from 'zustand/vanilla';
import { address64 } from '@/lib/rizin/mappedPage';
import type { Address } from '@/lib/rizin/analysisModel';

export interface Draft {
  text: string;
  view?: string;
}

export type Drafts = StoreApi<ReadonlyMap<string, Draft>>;

export const noDrafts = (): Drafts => createStore<ReadonlyMap<string, Draft>>(() => new Map());

const key = (address: Address) => address64(address)!;

export const draftAt = (drafts: ReadonlyMap<string, Draft>, address: Address) => drafts.size ? drafts.get(key(address)) : undefined;

export function keepDraft(drafts: Drafts, address: Address, draft: Draft | null) {
  const kept = new Map(drafts.getState());
  if (draft) kept.set(key(address), draft);
  else kept.delete(key(address));
  drafts.setState(kept, true);
}
