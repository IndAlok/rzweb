import { EllipsisVertical } from 'lucide-react';
import { MenuButton, type MenuItem } from '@/components/ui';
import type { RowActions } from '@/lib/rowActions';
import { cn } from '@/lib/utils';

export function RowMenu({ row, className }: { row: RowActions; className?: string }) {
  return (
    <MenuButton label={row.label} entries={row.entries}>
      {props => <button type="button" {...props} aria-label="More for this row" className={cn('grid shrink-0 place-items-center text-ink-2 active:bg-line aria-expanded:bg-line focus-visible:-outline-offset-2', className)}>
        <EllipsisVertical size={18} strokeWidth={1.5} aria-hidden="true" />
      </button>}
    </MenuButton>
  );
}

// what can be done with the selected row, below the view of a small screen. it is the start of the row's menu.
export function ActionBar({ row }: { row: RowActions }) {
  return (
    <div role="toolbar" aria-label={row.label} className="places box-content flex h-11 shrink-0 items-stretch border-t border-rule bg-chrome">
      {row.entries().filter((entry): entry is MenuItem => entry !== null).slice(0, 3).map(({ label, brief, run, blocked }) => (
        <button key={label} type="button" aria-label={brief && label} title={blocked} disabled={blocked !== undefined} onClick={run}
          className="min-w-0 flex-1 truncate border-r border-rule px-2 active:bg-line disabled:text-ink-3 focus-visible:-outline-offset-2">{brief ?? label}</button>
      ))}
      <RowMenu row={row} className="w-12" />
    </div>
  );
}
