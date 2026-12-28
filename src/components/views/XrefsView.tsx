import { useMemo, useState } from 'react';
import { Select } from '@/components/ui';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { useEngineData, useKept } from '@/hooks';
import type { RizinInstance, XrefEntry, XrefScope } from '@/lib/rizin';
import { addressValue, type Address, type XrefSource } from '@/lib/rizin/analysisModel';
import { formatAddressShort } from '@/lib/utils/format';
import { nameTone } from './functionRows';

interface XrefsViewProps {
  rizin: RizinInstance;
  revision: number;
  address: Address;
  onSeek?: (address: Address) => void;
  onBeside?: (address: Address) => void;
  className?: string;
}

type Row = XrefEntry & { direction: 'Incoming' | 'Outgoing' };
const columns: DataColumn<Row>[] = [
  { title: 'Direction', value: row => row.direction },
  { title: 'Type', tone: row => /^C(?:ALL|ODE)$/.test(row.type) ? 'text-flow' : 'text-data', value: row => row.type },
  { title: 'Source', kind: 'address', value: row => row.from },
  { title: 'Destination', kind: 'address', value: row => row.to },
  { title: 'Name', main: true, tone: row => nameTone(row.name), value: row => row.name },
  { title: 'Instruction', value: row => row.unread ? 'Not read' : row.opcode },
];

const commands: Record<XrefSource, string> = { aflj: 'afij / axtj', afx: 'afxj / axtj', instruction: 'axtj / axfj', empty: 'afij' };

export function XrefsView({ rizin, revision, address, onSeek, onBeside, className }: XrefsViewProps) {
  const [scope, setScope] = useKept<XrefScope>('Reference scope', 'auto');
  const [direction, setDirection] = useKept('Reference direction', 'both');
  const [attempt, setAttempt] = useState(0);
  const about = scope + '/' + address + '/' + direction;
  const invalid = addressValue(address) == null;
  const { value: result, error = result?.error } = useEngineData(rizin, [address, scope, attempt].join('/'), revision,
    engine => engine.getXrefs(address, scope), !invalid);

  const rows = useMemo(() => {
    const entries: Row[] = [];
    if (result && direction !== 'from') {
      for (const item of result.to) entries.push({ ...item, direction: 'Incoming' });
    }
    if (result && direction !== 'to') {
      for (const item of result.from) entries.push({ ...item, direction: 'Outgoing' });
    }
    return entries;
  }, [result, direction]);

  if (invalid) return <p className="p-3 text-ink-2">Select a function or instruction to see its references.</p>;
  return (
    <DataTable title="Cross-references" key={about} about={about} noun={['reference', 'references']}
      source={async () => ({ project: await rizin.exportedProject() })}
      options={{ Address: formatAddressShort(address), 'Reference scope': result?.scope ?? scope, Direction: direction }}
      className={className} rows={rows} columns={columns} onNavigate={onSeek} onBeside={onBeside}
      target={row => row.direction === 'Incoming' ? row.from : row.to} empty={result?.note ?? 'Nothing refers to this place, and it refers to nothing.'}
      state={error ? { status: 'unavailable', message: error } :
        result ? { status: 'ready', command: commands[result.source] } : { status: 'loading', message: 'Reading cross-references…' }}
      onReload={async () => setAttempt(attempt + 1)}
      tools={<>
        {result?.scope && <span role="status" className="font-mono text-xs text-ink-3">{result.scope} {formatAddressShort(result.address)}</span>}
        <Select aria-label="Reference scope" className="sm" value={scope} onChange={event => setScope(event.target.value as XrefScope)}>
          <option value="auto">Automatic</option>
          <option value="instruction">This instruction</option>
          <option value="function">Containing function</option>
        </Select>
        <Select aria-label="Reference direction" className="sm" value={direction} onChange={event => setDirection(event.target.value)}>
          <option value="both">Both directions</option>
          <option value="to">Incoming ({result?.to.length ?? 0})</option>
          <option value="from">Outgoing ({result?.from.length ?? 0})</option>
        </Select>
      </>}
    />
  );
}
