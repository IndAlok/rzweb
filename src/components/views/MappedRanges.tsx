import { useState } from 'react';
import { StatusRow } from '@/components/shell/StatusRow';
import { Button, Input, Select } from '@/components/ui';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { parseLocation } from '@/lib/rizin/navigation';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { asTyped } from '@/lib/asTyped';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import type { MapEdit, OpenMap } from '../../../mcp/src/fileMaps';

const hex = (value: number) => '0x' + value.toString(16);
const rangeText = ({ fd, offset, size, name }: OpenMap) =>
  [fd === undefined && `${hex(offset)} to ${hex(offset + size)}`, name].filter(Boolean).join(', ') || 'Other bytes';

const change = (rizin: RizinInstance, edit: MapEdit) => rizin.fileMaps(edit).then(() => true, error => {
  toast.error(reasonOf(error));
  return false;
});

// chooses between the ranges that share the current address, such as memory banks.
export function RangeChoice({ rizin, revision, address, row }: { rizin: RizinInstance; revision: number; address: Address; row?: boolean }) {
  const { value: maps = [] } = useEngineData(rizin, 'maps', revision, engine => engine.fileMaps());
  const at = BigInt(address);
  const here = maps.filter(map => at >= BigInt(map.address) && at < BigInt(map.address) + BigInt(map.size));
  if (here.length < 2) return null;
  const choice = (
    <Select aria-label="File range at this address" title="Several ranges of the file are mapped here" className={cn('font-mono text-xs', row ? 'min-w-0 flex-1' : 'h-full max-w-[24ch] shrink-0 rounded-none border-0 border-r border-rule bg-transparent')}
      value={here[here.length - 1].id} onChange={event => void change(rizin, { kind: 'show', id: Number(event.target.value) })}>
      {here.map(map => <option key={map.id} value={map.id}>{rangeText(map)}</option>)}
    </Select>
  );
  return row ? <StatusRow name="File range">{choice}</StatusRow> : choice;
}

export interface OpenRange {
  map: number;
  covered?: 'partly' | 'all';
}

export function RangeActions({ rizin, row }: { rizin: RizinInstance; row: OpenRange }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-rule px-3 py-2">
      {row.covered && <Button size="sm" variant="outline" onClick={() => void change(rizin, { kind: 'show', id: row.map })}>Show this range</Button>}
      <Button size="sm" variant="outline" onClick={() => void change(rizin, { kind: 'remove', id: row.map })}>Remove range</Button>
      {row.covered && <span className="text-ink-2">{row.covered === 'all' ? 'Hidden by another range' : 'Partly hidden by another range'}</span>}
    </div>
  );
}

const empty = { offset: '', address: '', size: '' };
const fields = { offset: 'File offset', address: 'Address', size: 'Length' };

export function MapRange({ rizin }: { rizin: RizinInstance }) {
  const [draft, setDraft] = useState(empty);
  const [busy, setBusy] = useState(false);
  const offset = parseLocation(draft.offset);
  const address = address64(draft.address.trim());
  const size = parseLocation(draft.size);
  return (
    <form aria-label="Map a file range" className="flex flex-wrap items-center gap-x-3 gap-y-1.5" onSubmit={event => {
      event.preventDefault();
      if (offset === null || !address || !size) return;
      setBusy(true);
      void change(rizin, { kind: 'add', offset, address, size }).then(done => {
        setBusy(false);
        if (done) setDraft(empty);
      });
    }}>
      {(['offset', 'address', 'size'] as const).map(field => (
        <label key={field} className="flex items-center gap-1.5">{fields[field]}
          <Input aria-label={fields[field]} className="sm w-32 font-mono text-xs" {...asTyped} value={draft[field]} disabled={busy} onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
        </label>
      ))}
      <Button size="sm" variant="outline" type="submit" disabled={busy || offset === null || !address || !size}>Map range</Button>
      <span className="text-ink-2">A new range lies on top of others at the same address. Notes and functions belong to the address.</span>
    </form>
  );
}
