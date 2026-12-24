import { useMemo } from 'react';
import { useEngineData, useKept } from '@/hooks';
import type { RizinInstance, XrefEntry, XrefScope } from '@/lib/rizin';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import type { Column } from '@/lib/rizin/tableData';
import { formatAddressShort } from '@/lib/utils/format';
import { NativeTable } from './NativeTable';

interface XrefsViewProps {
  rizin: RizinInstance;
  revision: number;
  address: Address;
  onSeek?: (address: Address) => void;
  onBeside?: (address: Address) => void;
  className?: string;
}

type Row = XrefEntry & { direction: 'Incoming' | 'Outgoing' };
const columns: Column<Row>[] = [
  { title: 'Direction', value: row => row.direction },
  { title: 'Type', value: row => row.type },
  { title: 'Source', kind: 'address', value: row => row.from },
  { title: 'Destination', kind: 'address', value: row => row.to },
  { title: 'Name', value: row => row.name },
  { title: 'Instruction', value: row => row.unread ? 'Not read' : row.opcode },
];

export function XrefsView({ rizin, revision, address, onSeek, onBeside, className }: XrefsViewProps) {
  const [scope, setScope] = useKept<XrefScope>('Reference scope', 'auto');
  const [direction, setDirection] = useKept('Reference direction', 'both');
  const about = scope + '/' + address + '/' + direction;
  const invalid = addressValue(address) == null;
  const { value: result, error = result?.error } = useEngineData(rizin, address + '/' + scope, revision,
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

  if (invalid) return <p className="p-3 text-sm">Select a function or instruction to see its references.</p>;
  return (
    <NativeTable title="Cross-references" key={about} about={about}
      source={async () => ({ project: await rizin.exportedProject() })}
      options={{ Address: formatAddressShort(address), 'Reference scope': result?.scope ?? scope, Direction: direction }}
      className={className} rows={rows} columns={columns} onNavigate={onSeek} onBeside={onBeside}
      target={row => row.direction === 'Incoming' ? row.from : row.to}
      state={error ? { status: 'unavailable', message: error } :
        result ? { status: 'ready' } : { status: 'loading', message: 'Reading cross-references…' }}
      tools={<>
        <select aria-label="Reference scope" className="h-8 rounded border bg-background px-2"
          value={scope} onChange={event => setScope(event.target.value as XrefScope)}>
          <option value="auto">Automatic</option>
          <option value="instruction">This instruction</option>
          <option value="function">Containing function</option>
        </select>
        <select aria-label="Reference direction" className="h-8 rounded border bg-background px-2"
          value={direction} onChange={event => setDirection(event.target.value)}>
          <option value="both">Both directions</option>
          <option value="to">Incoming ({result?.to.length ?? 0})</option>
          <option value="from">Outgoing ({result?.from.length ?? 0})</option>
        </select>
        {result?.scope && <span role="status" className="font-mono">
          {result.scope} {formatAddressShort(result.address)} · {result.source === 'instruction' ? 'axtj / axfj' : result.source}
        </span>}
      </>}
    />
  );
}
