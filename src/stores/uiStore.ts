import type { Decoder } from '@/lib/hex/decoded';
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
  paletteText: string;
  settingsDialogOpen: boolean;
  settingsPage: string;
  settingsRow?: string;
  shortcutsDialogOpen: boolean;
  currentAddress: Address;
  listing: ListingTarget | null;
  seeks: number;
  currentView: ActivePanel;
  viewFilter: string;
  hexJumps: number;
  bigEndian: boolean | null;
  decoder: Decoder;

  openPalette: (text?: string) => void;
  closePalette: () => void;
  setSettingsDialogOpen: (open: boolean, page?: string, row?: string) => void;
  setShortcutsDialogOpen: (open: boolean) => void;
  setBigEndian: (bigEndian: boolean | null) => void;
  setDecoder: (decoder: Decoder) => void;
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
  decoder: 'windows-1252',

  openPalette: (paletteText = '') => set({ commandPaletteOpen: true, paletteText }),
  closePalette: () => set({ commandPaletteOpen: false }),
  setSettingsDialogOpen: (settingsDialogOpen, settingsPage = 'general', settingsRow) => set({ settingsDialogOpen, settingsPage, settingsRow }),
  setShortcutsDialogOpen: (shortcutsDialogOpen) => set({ shortcutsDialogOpen }),
  setBigEndian: (bigEndian) => set({ bigEndian }),
  setDecoder: (decoder) => set({ decoder }),
  show: ({ view, filter, listing, address }, hexJump) => set(state => ({
    currentView: view, viewFilter: filter, listing, hexJumps: state.hexJumps + Number(hexJump),
    ...(address !== undefined && { currentAddress: address, seeks: state.seeks + 1 }),
  })),
}));
