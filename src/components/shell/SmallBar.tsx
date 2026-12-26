import { ArrowLeft, ChevronDown, EllipsisVertical, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { MenuButton, type BarMenu, type MenuEntry } from '@/components/ui';
import { sameNames, tabTitle } from '@/lib/rizin/tabNames';
import { tabName, type AnalysisTab } from '@/stores/tabStore';
import { MainMenu } from './MainMenu';

interface SmallBarProps {
  menus: BarMenu[];
  tabs: AnalysisTab[];
  active: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  // why no other file can be opened.
  full?: string;
  onAdd: () => void;
  back?: () => void;
  // opens the search field.
  find: () => void;
  showStatus: () => void;
  // edited bytes that were not downloaded.
  changed: boolean;
  children: ReactNode;
}

const square = 'grid h-12 w-11 shrink-0 place-items-center text-ink-2 enabled:active:bg-line disabled:opacity-40 aria-expanded:bg-line focus-visible:-outline-offset-2';

// the bar of a small screen: the menus, the open files, the way back, the search and the state.
export function SmallBar({ menus, tabs, active, onSelect, onClose, full, onAdd, back, find, showStatus, changed, children }: SmallBarProps) {
  const shown = tabs.find(({ id }) => id === active);
  const places = sameNames(tabs.map(({ file }) => file));
  const files = (): MenuEntry[] => [
    ...tabs.map(tab => ({
      label: tabName(tab), code: 'all', run: () => onSelect(tab.id), checked: tab.id === active, choice: true,
      hint: [places.get(tab.id), tab.trouble ?? (tab.phase ? 'analysis is running' : tab.file.temporary ? 'private' : undefined)].filter(Boolean).join(', ') || undefined,
    })),
    null,
    { label: 'Open another binary', run: onAdd, blocked: full },
    ...tabs.map(tab => ({ label: 'Close ' + tabName(tab), run: () => onClose(tab.id) })),
  ];
  return (
    <header data-pane="" className="flex h-12 shrink-0 items-center border-b border-rule bg-chrome">
      <MainMenu menus={menus} className={square} />
      <MenuButton label="Open binaries" entries={files}>
        {props => (
          <button type="button" {...props} title={shown && tabTitle(shown.file, tabName(shown))} className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-1 text-left active:bg-line aria-expanded:bg-line focus-visible:-outline-offset-2">
            {shown?.unsaved && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 bg-ink-2" />}
            <span translate="no" className="min-w-0 truncate font-mono">{shown?.file.name}</span>
            {shown?.copy && <span className="shrink-0 font-mono text-ink-3">({shown.copy})</span>}
            {shown?.trouble && <span className="shrink-0 text-danger">{shown.trouble === 'Rizin stopped' ? 'stopped' : 'failed'}</span>}
            {tabs.length > 1 && <span className="shrink-0 text-ink-3" title={tabs.length + ' open files'}>{tabs.length}</span>}
            <ChevronDown size={14} strokeWidth={1.5} className="shrink-0 text-ink-3" aria-hidden="true" />
          </button>
        )}
      </MenuButton>
      <button type="button" className={square} aria-label="Previous address" disabled={!back} onClick={back}><ArrowLeft size={20} strokeWidth={1.5} aria-hidden="true" /></button>
      {/* ios brings its keyboard only for a field that gets the focus during the tap. */}
      <button type="button" className={square} aria-label="Search" onClick={() => flushSync(find)}><Search size={20} strokeWidth={1.5} aria-hidden="true" /></button>
      {children}
      <button type="button" className={square + ' relative'} aria-label="Status" onClick={showStatus}>
        <EllipsisVertical size={20} strokeWidth={1.5} aria-hidden="true" />
        {changed && <><span aria-hidden="true" className="absolute right-2 top-3 h-1.5 w-1.5 bg-danger" /><span className="sr-only">Edited bytes were not downloaded yet.</span></>}
      </button>
    </header>
  );
}
