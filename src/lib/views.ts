import {
  ArrowLeftRight, ArrowUpRight, Braces, Code, Flag, Info, Layers, Layout, MessageSquare, Network, Package, Quote, ScrollText, Share2, Terminal,
  type LucideIcon,
} from 'lucide-react';
import type { ActivePanel } from '@/stores';

export interface View {
  id: ActivePanel;
  title: string;
  icon: LucideIcon;
  digit?: number;
  alias?: string;
}

const views: readonly View[] = [
  { id: 'terminal', title: 'Terminal', icon: Terminal, digit: 1 },
  { id: 'disasm', title: 'Disasm', alias: 'Disassembly', icon: Code, digit: 2 },
  { id: 'decompiler', title: 'Decompiler', alias: 'Pseudo-disassembly', icon: Braces },
  { id: 'hex', title: 'Hex', icon: Layout, digit: 3 },
  { id: 'strings', title: 'Strings', icon: Quote, digit: 4 },
  { id: 'graph', title: 'Graph', icon: Share2, digit: 5 },
  { id: 'xrefs', title: 'Xrefs', alias: 'Cross-references', icon: ArrowLeftRight },
  { id: 'scripts', title: 'Scripts', icon: ScrollText },
  { id: 'explorer', title: 'Explorer', icon: Layers },
  { id: 'flags', title: 'Flags', icon: Flag },
  { id: 'callgraph', title: 'Call graph', icon: Network },
  { id: 'imports', title: 'Imports', icon: Package, digit: 6 },
  { id: 'exports', title: 'Exports', icon: ArrowUpRight, digit: 7 },
  { id: 'sections', title: 'Sections', icon: Layers, digit: 8 },
  { id: 'info', title: 'Info', icon: Info, digit: 9 },
  { id: 'assistant', title: 'Assistant', icon: MessageSquare },
];

// chromeos uses alt+digit for apps.
const chromeos = typeof navigator !== 'undefined' && /\bCrOS\b/.test(navigator.userAgent);
export const VIEWS = chromeos ? views.map(view => ({ ...view, digit: undefined })) : views;

export type FirstView = 'file' | ActivePanel;

// code, or bytes when it is unrecognised.
export function firstView(wanted: FirstView, info: Record<string, unknown> | null | undefined, raw: boolean): ActivePanel {
  const chosen = VIEWS.find(({ id }) => id === wanted);
  if (chosen) return chosen.id;
  return raw || (info?.overview as { bin?: unknown } | undefined)?.bin ? 'disasm' : 'hex';
}

const withPseudo: readonly View[] = VIEWS.map(view => view.id === 'decompiler' ? { ...view, title: view.alias!, alias: view.title } : view);

// without a decompiler it shows pseudo disassembly.
export const viewsOf = (decompiles: boolean): readonly View[] => decompiles ? VIEWS : withPseudo;
