import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, ScrollArea } from '@/components/ui';
import { findFormats } from '../../../mcp/src/formatSearch';

export function KnownFormats({ onClose }: { onClose: () => void }) {
  const [filter, setFilter] = useState('');
  const { fileFormats, containers, processors } = findFormats(filter);
  const groups: { title: string; rows: [name: string, more: string][] }[] = [
    { title: 'Programs and other files', rows: fileFormats.map(([id, name]) => [name, id]) },
    { title: 'Files with others inside', rows: containers.map(([, name, endings]) => [name, endings.join(' ')]) },
    { title: 'Processors for files without a header', rows: processors.map(([arch, name, bits]) => [name, `${arch}, ${bits.join(', ')} bits`]) },
  ];
  const total = groups.reduce((sum, { rows }) => sum + rows.length, 0);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-3xl grid-rows-[auto_auto_1fr] gap-0 p-0 max-sm:h-dvh sm:h-[min(92vh,680px)]">
        <DialogHeader className="px-5 pt-3">
          <DialogTitle>What can be opened</DialogTitle>
          <DialogDescription>Any other file opens as raw bytes for a processor of your choice.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3 border-b border-rule px-5 py-3">
          <Input type="search" aria-label="Find a format" placeholder="Find a format, an ending or a processor" value={filter} autoComplete="off" spellCheck={false}
            className="h-control" onChange={event => setFilter(event.target.value)} />
          <p role="status" className="shrink-0 tabular-nums text-ink-2">{total === 1 ? '1 entry' : `${total} entries`}</p>
        </div>
        <ScrollArea tabIndex={0} role="region" aria-label="Known formats" className="min-h-0 p-5 focus-visible:-outline-offset-2">
          {groups.map(({ title, rows }) => !!rows.length && (
            <section key={title} className="mb-5">
              <h3 className="border-b border-rule pb-1 font-semibold">{title}</h3>
              <ul className="mt-1 gap-8 sm:columns-2">
                {rows.map(([name, more]) => (
                  <li key={name + more} className="flex break-inside-avoid items-baseline justify-between gap-4 py-0.5">
                    <span className="min-w-0 break-words">{name}</span>
                    <span className="max-w-[50%] shrink-0 break-words text-right font-mono text-[length:var(--list-size)] text-ink-2">{more}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
