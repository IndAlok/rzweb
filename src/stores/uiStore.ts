import type { Address } from '@/lib/rizin/analysisModel';
import type { ListingTarget } from '@/lib/rizin/listing';
import { create } from 'zustand';

export type ActivePanel =
  | 'terminal'
  | 'disasm'
  | 'decompiler'
  | 'hex'
  | 'strings'
  | 'graph'
  | 'xrefs'
  | 'scripts'
  | 'flags'
  | 'explorer'
  | 'callgraph'
  | 'imports'
  | 'exports'
  | 'sections'
  | 'info';

interface UIState {
  commandPaletteOpen: boolean;
  settingsDialogOpen: boolean;
  shortcutsDialogOpen: boolean;
  currentAddress: Address;
  // the code around it, as the last jump asked for it.
  listing: ListingTarget | null;
  // counts every seek, also one to the same address.
  seeks: number;
  currentView: ActivePanel;
  // what the table of a view is filtered by when it opens.
  viewFilter: string;
  // counts the jumps that the hex view follows to the cursor of its engine.
  hexJumps: number;

  setCommandPaletteOpen: (open: boolean) => void;
  setSettingsDialogOpen: (open: boolean) => void;
  setShortcutsDialogOpen: (open: boolean) => void;
  // a place that names no address is only another view of the current one.
  show: (place: { view: ActivePanel; filter: string; listing: ListingTarget; address?: Address }, hexJump: boolean) => void;
}

export const useUIStore = create<UIState>()((set) => ({
  commandPaletteOpen: false,
  settingsDialogOpen: false,
  shortcutsDialogOpen: false,
  currentAddress: 0,
  listing: null,
  seeks: 0,
  currentView: 'terminal',
  viewFilter: '',
  hexJumps: 0,

  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setSettingsDialogOpen: (settingsDialogOpen) => set({ settingsDialogOpen }),
  setShortcutsDialogOpen: (shortcutsDialogOpen) => set({ shortcutsDialogOpen }),
  show: ({ view, filter, listing, address }, hexJump) => set(state => ({
    currentView: view, viewFilter: filter, listing, hexJumps: state.hexJumps + Number(hexJump),
    ...(address !== undefined && { currentAddress: address, seeks: state.seeks + 1 }),
  })),
}));
