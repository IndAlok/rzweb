import { ChevronDown, Plus, X } from 'lucide-react';
import { memo, useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react';
import { MenuButton } from '@/components/ui';
import { useOverflow } from '@/hooks';
import { sameNames, tabPlace, tabTitle } from '@/lib/rizin/tabNames';
import { cn } from '@/lib/utils';
import { tabName, type AnalysisTab } from '@/stores/tabStore';

interface FileTabsProps {
  row: RefObject<HTMLDivElement | null>;
  tabs: AnalysisTab[];
  active: string | null;
  most: number;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onAdd: () => void;
}

const target = (key: string, index: number, count: number) => key === 'ArrowRight' ? (index + 1) % count
  : key === 'ArrowLeft' ? (index + count - 1) % count : key === 'Home' ? 0 : key === 'End' ? count - 1 : null;

export const FileTabs = memo(function FileTabs({ row, tabs, active, most, onSelect, onClose, onAdd }: FileTabsProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const over = useOverflow(scroller, tabs);
  const places = sameNames(tabs.map(({ file }) => file));
  useLayoutEffect(() => {
    row.current?.querySelector('[aria-pressed=true]')?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [row, active, tabs.length]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = target(event.key, index, tabs.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    row.current?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')[next]?.focus();
    onSelect(tabs[next].id);
  };

  return (
    <div className="flex min-w-0 items-end gap-0.5 md:ml-3">
      <div ref={scroller} tabIndex={-1} className="scrollbar-hidden flex min-w-0 items-end gap-0.5 overflow-x-auto">
        <div ref={row} role="group" aria-label="Open binaries" className="flex items-end gap-0.5">
          {tabs.map((tab, index) => {
            const { id, file, copy, phase, trouble, unsaved } = tab;
            const shown = id === active;
            return (
              <div key={id} translate="no" className={cn('group relative flex h-[30px] shrink-0 items-center rounded-t-lg border border-b-0 pl-3 pr-1 font-mono text-xs',
                shown ? '-mb-px h-[31px] border-rule bg-sheet text-ink' : 'border-transparent text-ink-2 hover:text-ink')}>
                <button type="button" title={tabTitle(file, tabName(tab))} aria-description={tabPlace(file)} aria-pressed={shown} className="flex h-full items-center gap-2 focus-visible:-outline-offset-2"
                  onClick={() => onSelect(id)} onKeyDown={event => onKeyDown(event, index)}>
                  <span className="max-w-[168px] truncate">{file.name}</span>
                  {copy && <span className="-ml-1 text-ink-3">({copy})</span>}
                  {places.has(id) && <span className="text-ink-3">{places.get(id)}</span>}
                  {file.temporary && <span className="font-sans text-ink-3">private</span>}
                  {phase && <span title="Analysis is running" className="text-ink-3">{phase}</span>}
                  {trouble && <span title={trouble} className="font-sans text-danger">{trouble === 'Rizin stopped' ? 'stopped' : 'failed'}<span className="sr-only"> {trouble}</span></span>}
                </button>
                <button type="button" aria-label={`Close ${tabName(tab)}`} title="Close tab" onClick={() => onClose(id)}
                  className="relative ml-1 grid h-5 w-5 place-items-center rounded-sm text-ink-3 hover:bg-line hover:text-ink pointer-coarse:h-8 pointer-coarse:w-8">
                  {/* a short save shows nothing */}
                  <span aria-hidden="true" className={cn('absolute h-1.5 w-1.5 bg-ink-2 transition-opacity duration-0 group-hover:opacity-0',
                    unsaved ? 'opacity-100 delay-700' : 'opacity-0')} />
                  <X size={14} strokeWidth={1.5} aria-hidden="true" className={cn('transition-opacity duration-0 group-hover:opacity-100 group-hover:delay-0', unsaved && 'opacity-0 delay-700')} />
                </button>
                {phase && <span aria-hidden="true" className="busy-line absolute inset-x-0 bottom-0 h-px" />}
              </div>
            );
          })}
        </div>
      </div>
      {over && (
        <MenuButton label="Open binaries" entries={() => tabs.map(tab => ({ label: tabName(tab), code: 'all', hint: places.get(tab.id), run: () => onSelect(tab.id), checked: tab.id === active, choice: true }))}>
          {props => <button type="button" {...props} aria-label="All open binaries" className="mb-1 grid h-6 w-5 shrink-0 place-items-center rounded text-ink-2 hover:bg-line hover:text-ink">
            <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" />
          </button>}
        </MenuButton>
      )}
      <button type="button" onClick={onAdd} disabled={tabs.length >= most} title={tabs.length >= most ? `Limit of ${most} binaries reached` : 'Open another binary'}
        className="mb-1 grid h-6 w-6 shrink-0 place-items-center rounded text-ink-2 enabled:hover:bg-line enabled:hover:text-ink disabled:text-ink-3 disabled:opacity-50">
        <Plus size={14} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
});
