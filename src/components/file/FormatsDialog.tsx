import { useRef, useState } from 'react';
import { Dialog, DialogPanel, Input } from '@/components/ui';
import { counted } from '@/lib/utils/format';
import { findFormats } from '../../../mcp/src/formatSearch';

// everything that can be opened, with the names that the engine has for it.
export function FormatsDialog({ close }: { close: () => void }) {
  const [filter, setFilter] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const { fileFormats, processors, containers } = findFormats(filter);
  const groups: [title: string, rows: [name: string, more: string][]][] = [
    [counted(fileFormats.length, 'file format'), fileFormats.map(([id, name]) => [name, id])],
    [counted(processors.length, 'processor'), processors.map(([arch, name, bits]) => [name, `${arch} ${bits.join('/')}`])],
    [counted(containers.length, 'kind of archive or image', 'kinds of archives and images'), containers.map(([, name, endings]) => [name, endings.join(' ')])],
  ];
  const found = groups.filter(([, rows]) => rows.length);
  const word = filter.trim();
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogPanel title="Formats and processors" text="Any other file opens as raw bytes, with the processor and the base address that you choose." width="lg" tall focusFirst={field}>
        <div className="sticky -top-1 z-10 bg-raised pb-3 pt-1">
          <Input ref={field} type="search" aria-label="Search formats and processors" placeholder="Name or file ending" value={filter} onChange={event => setFilter(event.target.value)} />
        </div>
        <p role="status" className={found.length ? 'sr-only' : 'text-ink-2 [overflow-wrap:anywhere]'}>
          {!found.length ? `Nothing here is called “${word}”.` : word && found.map(([title]) => title).join(', ')}
        </p>
        {found.map(([title, rows]) => (
          <section key={rows[0][1]} className="mb-5">
            <h3 className="mb-1 font-semibold">{title}</h3>
            <ul className="grid gap-x-8 border-t border-rule sm:grid-cols-2">
              {rows.map(([name, more]) => (
                <li key={more} className="flex items-baseline gap-3 border-b border-rule py-1">
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{name}</span>
                  <span translate="no" className="max-w-[55%] text-right font-mono text-xs text-ink-3">{more}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </DialogPanel>
    </Dialog>
  );
}
