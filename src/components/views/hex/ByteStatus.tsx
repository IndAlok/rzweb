import { rangeText } from '@/lib/hex/text';
import { useShownBytes, type HexPane } from '@/lib/shownBytes';
import { cn } from '@/lib/utils';

// the selected bytes and the way to their code, in a line around the hex view. they give way last where it is narrow.
export function ByteStatus({ pane, className }: { pane: HexPane; className?: string }) {
  const shown = useShownBytes(pane);
  if (!shown) return null;
  const { from, to, addresses, open } = shown;
  const range = rangeText(from, to);
  return (
    <div className={cn('flex h-full min-w-0 shrink-[0.01] items-center gap-3 whitespace-nowrap font-mono text-xs text-ink-2', className)}>
      <span data-bytes="" translate="no" title={range} className="truncate tabular-nums text-ink">{range}</span>
      {open && <button type="button" className="max-lg:hidden enabled:hover:text-ink enabled:hover:underline disabled:text-ink-3" disabled={addresses.length !== 1} onClick={() => open(addresses[0])}>
        {addresses.length === 1 ? 'Code at ' + addresses[0] : addresses.length ? 'Mapped more than once' : 'Not mapped'}
      </button>}
    </div>
  );
}
