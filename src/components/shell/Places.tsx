import { Code, Ellipsis, List, PanelBottom, SquareTerminal, Table2 } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui';
import { useTabFocus } from '@/hooks/useTabFocus';
import type { RowActions } from '@/lib/rowActions';
import { KEYS } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import type { View } from '@/lib/views';
import type { ActivePanel } from '@/stores';
import { RowMenu } from './ActionBar';
import { VIEW_GROUPS } from './menus';
import { PLACES, type PlaceId } from './smallPlaces';
import { Toggle, type Part } from './ViewTabs';

const tall = 'my-0 h-full w-11 pointer-coarse:h-full pointer-coarse:w-11';

const icons = { code: Code, functions: List, data: Table2, terminal: SquareTerminal, more: Ellipsis };

// the bottom bar of a small screen, in reach of the thumb.
export function Places({ current, onPlace }: { current: PlaceId; onPlace: (place: PlaceId) => void }) {
  return (
    <nav aria-label="Places" data-pane="" className="places safe-bottom flex shrink-0 border-t border-rule bg-chrome">
      {PLACES.map(({ id, title }) => {
        const Icon = icons[id];
        const here = id === current;
        return (
          <button key={id} type="button" aria-current={here || undefined} onClick={() => onPlace(id)}
            className={cn('relative grid h-14 min-w-0 flex-1 content-center justify-items-center gap-0.5 text-xs text-ink-2 active:bg-line focus-visible:-outline-offset-2', here && 'font-semibold text-ink')}>
            {here && <span aria-hidden="true" className="absolute inset-x-3 top-0 h-0.5 bg-ink" />}
            <Icon size={20} strokeWidth={here ? 2 : 1.5} aria-hidden="true" />
            <span className="steady" data-text={title}>{title}</span>
          </button>
        );
      })}
    </nav>
  );
}

// the views of the place on screen. without height for the bottom bar every view is here, and the function list.
export function PlaceTabs({ views, current, onView, all, row: selected, shown: open, toggle }: {
  views: readonly View[];
  current: ActivePanel;
  onView: (view: ActivePanel) => void;
  all: boolean;
  // the row whose actions have no bar of their own.
  row: RowActions | null;
  shown: Record<Part, boolean>;
  toggle: (part: Part) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const shown = all ? VIEW_GROUPS.flat() : VIEW_GROUPS.find(group => group.includes(current))!;
  useTabFocus(row, current);
  useLayoutEffect(() => {
    row.current!.querySelector('[data-state=active]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, all]);
  return (
    <div className="box-content flex h-11 shrink-0 items-stretch border-b border-rule bg-chrome">
      {all && <Toggle name="function list" keys={KEYS.functions} on={open.functions} icon={List} size={18} toggle={() => toggle('functions')} className={tall} />}
      <div ref={row} className="scrollbar-hidden flex min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
        <Tabs value={current} onValueChange={view => onView(view as ActivePanel)} className="flex">
          <TabsList aria-label="Views" className="h-full">
            {shown.map(id => <TabsTrigger key={id} value={id} className="px-3">{views.find(view => view.id === id)!.title}</TabsTrigger>)}
          </TabsList>
        </Tabs>
      </div>
      {selected && <RowMenu row={selected} className="w-11" />}
      <Toggle name="inspector" keys={KEYS.inspector} on={open.inspector} icon={PanelBottom} size={18} toggle={() => toggle('inspector')} className={tall} />
    </div>
  );
}
