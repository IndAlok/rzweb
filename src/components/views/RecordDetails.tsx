import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { AddressText, zeros } from '@/components/ui/AddressText';
import { VisibleText } from '@/components/ui/VisibleText';
import type { Address } from '@/lib/rizin/analysisModel';
import { membersOf, type Described, type Table } from '@/lib/rizin/records';
import { nameTone } from './functionRows';

const STEP = 100;

interface RecordDetailsProps {
  row: Described;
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

// what a record leads to, and what belongs to it.
export function RecordDetails({ row, table, inspect, onSeek, onHex, onPhysical, onType, classLink, children }: RecordDetailsProps) {
  const [limit, setLimit] = useState(STEP);
  const { name, address, exact, physical, target, value } = row;
  const members = membersOf(value, table);
  const actions: [string, () => void][] = [
    ...onType ? [['Type details', onType] as [string, () => void]] : [],
    ...exact ? [['Mapped bytes', () => inspect(exact)] as [string, () => void]] : [],
    ...address !== null ? [['Disassembly', () => onSeek(address)] as [string, () => void]] : [],
    ...target !== null ? [['Destination', () => onSeek(target)] as [string, () => void]] : [],
    ...physical !== null ? [['File bytes', () => onPhysical(physical)] as [string, () => void]]
      : address !== null ? [['Show in hex', () => onHex(address)] as [string, () => void]] : [],
  ];
  return (
    <>
      {actions.length > 0 && <div className="flex flex-wrap gap-1.5 px-3 pb-2">
        {actions.map(([label, run]) => <Button key={label} size="sm" variant="outline" onClick={run}>{label}</Button>)}
      </div>}
      {members.length > 0 && <ul aria-label={'Members of ' + name} className="border-t border-rule px-3 py-2 font-mono text-xs leading-5">
        {members.slice(0, limit).map(({ kind, name, address, detail }, i) => {
          const showClass = kind === 'base' ? classLink(name) : undefined;
          return (
            <li key={i} className="flex flex-wrap gap-x-3 pointer-coarse:min-h-8 pointer-coarse:items-center sm:grid sm:grid-cols-[6ch_18ch_minmax(0,1fr)]">
              <span className="font-sans text-ink-2">{kind}</span>
              {address ? <button type="button" {...zeros(address, 8)} className="zeros text-left text-ink-2 underline-offset-2 hover:underline" aria-label={'Go to ' + name}
                onClick={() => kind === 'method' ? onSeek(address) : inspect(address)}><AddressText address={address} /></button> : <span />}
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {showClass ? <button type="button" className="text-left underline underline-offset-2 hover:text-ink-2" onClick={showClass}>{name}</button>
                  : <span className={kind === 'method' ? 'text-func' : nameTone(name)}><VisibleText text={name} /></span>}
                {detail && <span className="ml-3 text-ink-2">{detail}</span>}
              </span>
            </li>
          );
        })}
        {members.length > limit && <li className="pt-1.5">
          <Button size="sm" variant="outline" onClick={() => setLimit(limit + STEP)}>Show {Math.min(STEP, members.length - limit)} more</Button>
        </li>}
      </ul>}
      {children}
    </>
  );
}
