import { Fragment } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';
import type { GraphElements } from '@/lib/rizin/graphs';
import { formatAddressShort } from '@/lib/utils/format';
import { visibleText } from '@/lib/visibleText';

const MOST = 50;

function Places<T>({ rows, at, children, onOpen }: { rows: T[]; at: (row: T) => Address; children?: (row: T) => string; onOpen: (address: Address) => void }) {
  return <>
    {rows.slice(0, MOST).map((row, i) => <Fragment key={i}>
      {i > 0 && ', '}
      <button type="button" translate="no" className="font-mono text-xs underline-offset-2 hover:underline pointer-coarse:py-2" onClick={() => onOpen(at(row))}>{formatAddressShort(at(row))}</button>
      {children?.(row)}
    </Fragment>)}
    {rows.length > MOST && ` and ${(rows.length - MOST).toLocaleString('en-US')} more, which the JSON export lists`}.
  </>;
}

const count = (n: number, noun: string) => n.toLocaleString('en-US') + ' ' + noun + (n === 1 ? '' : 's');

function outsideCount(outside: NonNullable<GraphElements['outside']>) {
  const jumps = outside.filter(({ type }) => type === 'jump').length;
  const calls = outside.length - jumps;
  const parts = [calls && count(calls, 'call'), jumps && count(jumps, 'jump')].filter(Boolean).join(' and ');
  return parts + (outside.length === 1 ? ' is' : ' are');
}

export function GraphRemarks({ graph: { unresolved = [], outside = [], uncounted }, names, onOpen }: {
  graph: GraphElements; names: ReadonlyMap<Address, string>; onOpen: (address: Address) => void;
}) {
  if (!unresolved.length && !outside.length && !uncounted) return null;
  const one = unresolved.length === 1;
  return (
    <div role="status" className="max-h-40 shrink-0 overflow-auto border-b border-rule px-3 py-1.5">
      {unresolved.length > 0 && <p>
        Blocks can be missing. Rizin did not find out where {one ? 'this jump leads' : 'these jumps lead'}: <Places rows={unresolved} at={address => address} onOpen={onOpen} />
      </p>}
      {outside.length > 0 && <p>
        {outsideCount(outside)} in code that belongs to no function and not part of this graph: <Places
          rows={outside} at={({ from }) => from} onOpen={onOpen}>{({ to }) => ' to ' + visibleText(names.get(to) ?? formatAddressShort(to))}</Places>
      </p>}
      {uncounted && <p>{uncounted}</p>}
    </div>
  );
}
