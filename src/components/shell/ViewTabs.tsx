import { ChevronDown, Columns2, PanelBottom, PanelLeft, PanelRight, type LucideIcon } from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { MenuButton, Tabs, TabsList, TabsTrigger } from '@/components/ui';
import type { MenuEntry } from '@/components/ui/Menu';
import { useTabFocus } from '@/hooks/useTabFocus';
import { ALT_KEY, KEYS, keyText } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import type { View } from '@/lib/views';
import type { ActivePanel } from '@/stores';
import { fitTabs } from './fitTabs';
import { VIEW_GROUPS } from './menus';

const MORE = 72;
const GAP = 17;

interface ViewTabsProps {
  views: readonly View[];
  current: ActivePanel;
  onView: (view: ActivePanel) => void;
  // the choices for the second pane.
  panes: () => MenuEntry[];
  split: boolean;
  disabled: boolean;
  shown: Record<Part, boolean>;
  toggle: (part: Part) => void;
}

export type Part = 'functions' | 'inspector' | 'drawer';

const icon = 'my-auto grid h-6 w-7 shrink-0 place-items-center rounded text-ink-2 enabled:hover:bg-line enabled:hover:text-ink aria-expanded:bg-ink aria-expanded:text-sheet disabled:opacity-50 pointer-coarse:h-8 pointer-coarse:w-10';

export function Toggle({ name, keys, on, icon: Icon, size = 14, disabled, toggle, className }: {
  name: string;
  keys: readonly string[];
  on: boolean;
  icon: LucideIcon;
  size?: number;
  disabled?: boolean;
  toggle: () => void;
  className?: string;
}) {
  const title = (on ? 'Hide ' : 'Show ') + name;
  return (
    <button type="button" title={`${title} (${keyText(keys)})`} aria-label={title} disabled={disabled} onClick={toggle} className={cn(icon, on && 'text-ink', className)}>
      <Icon size={size} strokeWidth={on ? 2 : 1.5} aria-hidden="true" />
    </button>
  );
}

// the views in groups. those without room are in the menu at the end.
export const ViewTabs = memo(function ViewTabs({ views, current, onView, panes, split, disabled, shown: open, toggle }: ViewTabsProps) {
  const row = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  const [widths, setWidths] = useState<number[]>([]);
  const tabs = useMemo(() => VIEW_GROUPS.flatMap((group, n) => group.map((id, i) => ({ ...views.find(view => view.id === id)!, starts: n > 0 && i === 0 }))), [views]);

  // every tab is there once to be measured, before anything is painted.
  useLayoutEffect(() => {
    if (widths.length) return;
    const found = [...row.current!.querySelectorAll<HTMLElement>('[role=tab]')].map((tab, i) => tab.offsetWidth + (tabs[i].starts ? GAP : 0));
    if (found.every(Boolean)) setWidths(found);
  }, [widths, tabs]);
  useLayoutEffect(() => {
    const element = row.current!;
    const look = () => setRoom(element.clientWidth);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(element);
    // the names get their width from the font, the density and the size of the letters.
    const again = () => setWidths([]);
    document.fonts?.addEventListener?.('loadingdone', again);
    const root = new MutationObserver(again);
    root.observe(document.documentElement, { attributes: true, attributeFilter: ['data-density', 'style', 'class'] });
    return () => {
      watch.disconnect();
      root.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', again);
    };
  }, []);
  useLayoutEffect(() => setWidths([]), [tabs]);

  useTabFocus(row, current);

  const at = tabs.findIndex(({ id }) => id === current);
  const shown = new Set(widths.length === tabs.length ? fitTabs(widths, room, MORE, at) : tabs.map((_, i) => i));
  const hidden = tabs.filter((_, i) => !shown.has(i));

  return (
    <div className="flex h-8 shrink-0 items-stretch border-b border-rule bg-chrome pr-1">
      <div className="flex pl-1"><Toggle name="function list" keys={KEYS.functions} on={open.functions} icon={PanelLeft} toggle={() => toggle('functions')} /></div>
      <div ref={row} className="flex min-w-0 flex-1 items-stretch overflow-hidden">
        <Tabs value={current} onValueChange={view => onView(view as ActivePanel)} className="flex">
          <TabsList aria-label="Views" className="pl-1">
            {tabs.map(({ id, title, digit, starts }, i) => shown.has(i) && (
              <TabsTrigger key={id} value={id} title={digit ? keyText([ALT_KEY, String(digit)]) : undefined}
                className={cn(starts && 'ml-[17px] before:absolute before:-left-[9px] before:top-[9px] before:h-3.5 before:w-px before:bg-edge/60')}>{title}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {hidden.length > 0 && (
          <MenuButton label="More views" entries={() => hidden.map(({ id, title, digit }) => ({ label: title, run: () => onView(id), keys: digit && keyText([ALT_KEY, String(digit)]) }) as MenuEntry)}>
            {props => <button type="button" {...props} className="tab gap-0.5 aria-expanded:text-ink"><span>More</span><span className="sr-only"> views</span>
              <ChevronDown size={14} strokeWidth={1.5} aria-hidden="true" /></button>}
          </MenuButton>
        )}
      </div>
      <MenuButton label="Second pane" entries={panes}>
        {props => <button type="button" {...props} title="Second pane" aria-label="Second pane" disabled={disabled} className={cn(icon, split && 'text-ink')}>
          <Columns2 size={14} strokeWidth={split ? 2 : 1.5} aria-hidden="true" />
        </button>}
      </MenuButton>
      <Toggle name="terminal drawer" keys={KEYS.drawer} on={open.drawer} icon={PanelBottom} disabled={disabled} toggle={() => toggle('drawer')} />
      <Toggle name="inspector" keys={KEYS.inspector} on={open.inspector} icon={PanelRight} toggle={() => toggle('inspector')} />
    </div>
  );
});
