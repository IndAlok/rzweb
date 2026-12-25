import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui';
import { useEngineData } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { parseLocation } from '@/lib/rizin/navigation';
import type { MapEdit, OpenMap } from '../../../mcp/src/fileMaps';

const hex = (value: number) => '0x' + value.toString(16);
const rangeText = ({ fd, offset, size, name }: OpenMap) =>
  [fd === undefined && `${hex(offset)} to ${hex(offset + size)}`, name].filter(Boolean).join(' · ') || 'Other bytes';

const change = (rizin: RizinInstance, edit: MapEdit) => rizin.fileMaps(edit).then(() => true, error => {
  toast.error(error instanceof Error ? error.message : String(error));
  return false;
});

// chooses between the ranges that share the current address, such as memory banks.
export function RangeChoice({ rizin, revision, address }: { rizin: RizinInstance; revision: number; address: Address }) {
  const { value: maps = [] } = useEngineData(rizin, 'maps', revision, engine => engine.fileMaps());
  const at = BigInt(address);
  const here = maps.filter(map => at >= BigInt(map.address) && at < BigInt(map.address) + BigInt(map.size));
  if (here.length < 2) return null;
  return (
    <select aria-label="File range at this address" title="Several ranges of the file are mapped here" className="max-w-40 rounded border bg-background p-1 font-mono"
      value={here[here.length - 1].id} onChange={event => void change(rizin, { kind: 'show', id: Number(event.target.value) })}>
      {here.map(map => <option key={map.id} value={map.id}>{rangeText(map)}</option>)}
    </select>
  );
}

export interface OpenRange {
  map: number;
  covered?: 'partly' | 'all';
}

export function RangeActions({ rizin, row }: { rizin: RizinInstance; row: OpenRange }) {
  return (
    <div className="flex flex-wrap items-center gap-1 px-2 pt-1">
      {row.covered && <Button size="sm" variant="outline" onClick={() => void change(rizin, { kind: 'show', id: row.map })}>Show this range</Button>}
      <Button size="sm" variant="outline" onClick={() => void change(rizin, { kind: 'remove', id: row.map })}>Remove range</Button>
      {row.covered && <span className="text-muted-foreground">{row.covered === 'all' ? 'Hidden by another range' : 'Partly hidden by another range'}</span>}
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
    <form className="flex flex-wrap items-center gap-2 border-b p-2" onSubmit={event => {
      event.preventDefault();
      if (offset === null || !address || !size) return;
      setBusy(true);
      void change(rizin, { kind: 'add', offset, address, size }).then(done => {
        setBusy(false);
        if (done) setDraft(empty);
      });
    }}>
      <span>Map a file range</span>
      {(['offset', 'address', 'size'] as const).map(field => (
        <input key={field} aria-label={fields[field]} placeholder={fields[field]} className="w-32 rounded border bg-background p-1 font-mono"
          value={draft[field]} onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
      ))}
      <Button size="sm" variant="outline" type="submit" disabled={busy || offset === null || !address || !size}>Map range</Button>
      <span className="text-muted-foreground">A new range lies on top of others at the same address. Notes and functions belong to the address.</span>
    </form>
  );
}
