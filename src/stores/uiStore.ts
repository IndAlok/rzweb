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
  | 'info'
  | 'assistant';

interface UIState {
  commandPaletteOpen: boolean;
  // what is typed there when it opens.
  paletteText: string;
  settingsDialogOpen: boolean;
  // the page of the settings that is shown first.
  settingsPage: string;
  // the id of the control that gets the focus there.
  settingsRow?: string;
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
  // how the values of bytes are read. null goes by the file.
  bigEndian: boolean | null;

  openPalette: (text?: string) => void;
  closePalette: () => void;
  setSettingsDialogOpen: (open: boolean, page?: string, row?: string) => void;
  setShortcutsDialogOpen: (open: boolean) => void;
  setBigEndian: (bigEndian: boolean | null) => void;
  // a place that names no address is only another view of the current one.
  show: (place: { view: ActivePanel; filter: string; listing: ListingTarget; address?: Address }, hexJump: boolean) => void;
}

export const useUIStore = create<UIState>()((set) => ({
  commandPaletteOpen: false,
  paletteText: '',
  settingsDialogOpen: false,
  settingsPage: 'general',
  shortcutsDialogOpen: false,
  currentAddress: 0,
  listing: null,
  seeks: 0,
  currentView: 'disasm',
  viewFilter: '',
  hexJumps: 0,
  bigEndian: null,

  openPalette: (paletteText = '') => set({ commandPaletteOpen: true, paletteText }),
  closePalette: () => set({ commandPaletteOpen: false }),
  setSettingsDialogOpen: (settingsDialogOpen, settingsPage = 'general', settingsRow) => set({ settingsDialogOpen, settingsPage, settingsRow }),
  setShortcutsDialogOpen: (shortcutsDialogOpen) => set({ shortcutsDialogOpen }),
  setBigEndian: (bigEndian) => set({ bigEndian }),
  show: ({ view, filter, listing, address }, hexJump) => set(state => ({
    currentView: view, viewFilter: filter, listing, hexJumps: state.hexJumps + Number(hexJump),
    ...(address !== undefined && { currentAddress: address, seeks: state.seeks + 1 }),
  })),
}));
