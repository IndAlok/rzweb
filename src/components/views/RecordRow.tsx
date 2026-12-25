import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import type { Address } from '@/lib/rizin/analysisModel';
import { membersOf, type describe, type Table } from '@/lib/rizin/records';

const step = 100;
const link = 'underline-offset-4 hover:underline';

interface RecordRowProps {
  row: ReturnType<typeof describe>;
  table: Table;
  inspect: (address: string) => void;
  onSeek: (address: Address) => void;
  onHex: (address: Address) => void;
  onPhysical: (offset: number) => void;
  onType?: () => void;
  // undefined for a class that this table does not list.
  classLink: (name: string) => (() => void) | undefined;
  children?: ReactNode;
}

export function RecordRow({ row, table, inspect, onSeek, onHex, onPhysical, onType, classLink, children }: RecordRowProps) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(step);
  const { name, detail, address, exact, destination, physical, target, value } = row;
  const members = open ? membersOf(value, table) : [];
  return (
    <details className="border-b border-border/60" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer break-all px-3 py-2 hover:bg-accent">
        {name} <span className="text-muted-foreground">{detail}</span>
        {exact && <span className="ml-3 text-primary">{exact}</span>}
        {destination && <span> → {destination}</span>}
        {physical !== null && <span className="ml-3">file 0x{physical.toString(16)}</span>}
      </summary>
      <div className="flex flex-wrap gap-1 px-2">
        {onType && <Button size="sm" variant="outline" onClick={onType}>Type details</Button>}
        {exact && <Button size="sm" variant="outline" onClick={() => inspect(exact)}>Mapped bytes</Button>}
        {address !== null && <Button size="sm" variant="outline" onClick={() => onSeek(address)}>Disassembly</Button>}
        {target !== null && <Button size="sm" variant="outline" onClick={() => onSeek(target)}>Destination</Button>}
        {physical !== null ? <Button size="sm" variant="outline" onClick={() => onPhysical(physical)}>File bytes</Button>
          : address !== null && <Button size="sm" variant="outline" onClick={() => onHex(address)}>Show in hex</Button>}
      </div>
      {members.length > 0 && <ul aria-label={'Members of ' + name} className="px-3 py-2">
        {members.slice(0, limit).map(({ kind, name, address, detail }, i) => {
          const showClass = kind === 'base' ? classLink(name) : undefined;
          return (
            <li key={i} className="flex flex-wrap gap-x-3 py-0.5">
              <span className="w-12 text-muted-foreground">{kind}</span>
              {address && <button className={'text-code-address ' + link} aria-label={'Go to ' + name}
                onClick={() => kind === 'method' ? onSeek(address) : inspect(address)}>{address}</button>}
              {showClass ? <button className={'break-all text-left ' + link} onClick={showClass}>{name}</button>
                : <span className="break-all">{name}</span>}
              <span className="text-muted-foreground">{detail}</span>
            </li>
          );
        })}
        {members.length > limit && <li className="pt-1">
          <Button size="sm" variant="outline" onClick={() => setLimit(limit + step)}>Show {Math.min(step, members.length - limit)} more</Button>
        </li>}
      </ul>}
      {open && children}
      <pre className="overflow-auto bg-muted/30 p-3">{JSON.stringify(value, null, 2)}</pre>
    </details>
  );
}
