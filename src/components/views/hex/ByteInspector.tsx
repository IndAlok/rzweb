import { X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { Button, OriginalName } from '@/components/ui';
import { useEngineData, useSettled } from '@/hooks';
import { countText, rangeText } from '@/lib/hex/text';
import type { RizinInstance } from '@/lib/rizin';
import { useShownBytes, type HexPane } from '@/lib/shownBytes';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';
import { visibleText } from '@/lib/visibleText';
import { ByteText } from './ByteText';
import { ByteOrder, ValueTable } from './ByteValues';

const Row = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex min-h-5 gap-2"><dt className="w-[72px] shrink-0 text-ink-2">{name}</dt><dd translate="no" className="min-w-0 select-text font-mono text-xs leading-5 [overflow-wrap:anywhere]">{children}</dd></div>
);

export function ByteInspector({ pane, instance, revision, close }: { pane: HexPane; instance: RizinInstance; revision: number; close?: () => void }) {
  const shown = useShownBytes(pane);
  const address = useSettled(shown?.addresses[0] ?? null, 140);
  const { value } = useEngineData(instance, address, revision, rz => rz.describeAddress(address!), address !== null);
  // keeps the last value briefly, or it flickers with every step.
  const last = useRef(value);
  if (value) last.current = value;
  if (!shown) return null;
  const { cursor, from, to, size, addresses, open } = shown;
  const place = addresses.length ? last.current : undefined;
  const late = addresses.length > 0 && (!value || address !== addresses[0]) && 'invisible transition-[visibility] delay-200';
  const named = (name?: string, color?: string) => <span className={cn(name ? color : 'text-ink-3', late)}>{name ? visibleText(name) : '—'}</span>;
  return (
    <aside aria-label="Inspector" className="flex h-full min-h-0 flex-col bg-sheet">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-rule pl-3.5 pr-2 max-sm:h-11 max-sm:pr-0.5">
        <h2 className="font-semibold">Inspector</h2>
        <span translate="no" className="min-w-0 flex-1 truncate text-right font-mono text-xs text-ink-3">0x{cursor.toString(16)}</span>
        <ByteOrder pane={pane} />
        {close && <Button variant="ghost" size="icon-sm" aria-label="Close inspector" onClick={close}><X size={16} strokeWidth={1.5} aria-hidden="true" /></Button>}
      </div>
      <div tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <section aria-label="Values" className="border-b border-rule px-3.5 pb-3 pt-2.5">
          <h3 className="mb-1 font-semibold">Values</h3>
          <ValueTable pane={pane} />
        </section>
        <section aria-label="Place" className="px-3.5 pb-3 pt-2.5">
          <h3 className="mb-1 font-semibold">Place</h3>
          <dl>
            <Row name="Offset">0x{cursor.toString(16)} <span className="text-ink-2">{cursor}</span></Row>
            <Row name="Address">
              {addresses.length ? addresses.map(at => <button key={at} type="button" className="mr-3 hover:underline" title="Show in the listing" onClick={() => open?.(at)}>{formatAddressShort(at)}</button>)
                : <span className="text-ink-2">Not mapped</span>}
            </Row>
            <Row name="Section">{named(place?.section?.name)}</Row>
            <Row name="Function">{named(place?.fn?.name, 'text-func')}{!late && <OriginalName name={place?.fn?.original} />}</Row>
            <Row name="Name">{named(place?.flag?.name === place?.fn?.name ? undefined : place?.flag?.name)}</Row>
            <Row name="File size">{countText(size)}</Row>
            {to - from > 1 && <Row name="Selection">{rangeText(from, to)}</Row>}
          </dl>
        </section>
        <section aria-label="Text" className="border-t border-rule px-3.5 pb-3 pt-2.5">
          <h3 className="mb-1 font-semibold">Text</h3>
          <ByteText pane={pane} />
        </section>
      </div>
    </aside>
  );
}
