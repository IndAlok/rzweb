import type { Address } from '@/lib/rizin/analysisModel';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui';
import { useKept } from '@/hooks';
import type { RzString } from '@/types/rizin';
import { fileOffset, tableAddress, type Column } from '@/lib/rizin/tableData';
import { longestMinimum, standardScan, stringEncodings, type StringScan } from '../../../mcp/src/stringScan';
import { NativeTable, type TableControls } from './NativeTable';

interface StringsProps extends TableControls {
  strings: RzString[];
  imageSize: number;
  onReload: (scan?: StringScan) => Promise<unknown>;
  onReferences?: (address: Address) => void;
}

function ScanForm({ scan, busy, onScan }: { scan: StringScan; busy: boolean; onScan: (scan: StringScan) => void }) {
  const [minimum, setMinimum] = useState(String(scan.minimum));
  const [encoding, setEncoding] = useState(scan.encoding);
  return <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
    event.preventDefault();
    onScan({ minimum: Number(minimum), encoding });
  }}>
    <label className="flex items-center gap-1">Read strings of
      <input type="number" aria-label="Shortest string to read" value={minimum} min={1} max={longestMinimum} required
        className="h-8 w-16 rounded border bg-background px-2" onChange={event => setMinimum(event.target.value)} />
      or more characters</label>
    <label className="flex items-center gap-1">as
      <select className="h-8 rounded border bg-background px-2" aria-label="Read strings as" value={encoding}
        onChange={event => setEncoding(event.target.value)}>
        {stringEncodings.map(name => <option key={name} value={name}>{name === 'guess' ? 'any encoding' : name}</option>)}
      </select>
    </label>
    <Button type="submit" variant="outline" size="sm" disabled={busy}>Read again</Button>
  </form>;
}

export function StringsView({ strings, imageSize, onReferences, state, onReload, ...controls }: StringsProps) {
  const [encoding, setEncoding] = useKept('String encoding', '');
  const [minimum, setMinimum] = useKept('String length', '');
  const [reading, setReading] = useState(false);
  const scan = state?.scan ?? standardScan;
  const read = async (wanted: StringScan) => {
    setReading(true);
    try {
      await onReload(wanted);
    } catch (error) {
      toast.error('Strings not read again', { description: error instanceof Error ? error.message : String(error) });
    } finally {
      setReading(false);
    }
  };
  const encodings = useMemo(() => [...new Set(strings.map(item => item.type).filter(Boolean))].sort(), [strings]);
  const rows = useMemo(() => strings.filter(row => (!encoding || row.type === encoding)
    && (!minimum || row.length >= Number(minimum))), [strings, encoding, minimum]);
  const columns = useMemo<Column<RzString>[]>(() => [
    { title: 'String', value: row => row.string },
    { title: 'Virtual address', kind: 'address', value: row => row.vaddr },
    { title: 'File offset', kind: 'file', value: row => fileOffset(row.paddr, imageSize) },
    { title: 'Length', kind: 'number', value: row => row.length },
    { title: 'Bytes', kind: 'number', value: row => row.size },
    { title: 'Encoding', value: row => row.type },
    { title: 'Section', value: row => row.section },
  ], [imageSize]);
  return <NativeTable title="Strings" rows={rows} columns={columns} copy={row => row.string}
    options={{ Encoding: encoding, 'Min length': minimum, 'Read strings of': scan.minimum + ' or more characters', 'Read strings as': scan.encoding }}
    state={reading ? { ...state, status: 'loading', message: 'Reading the strings again…' } : state} onReload={onReload}
    tools={<>
      <select className="h-8 rounded border bg-background px-2" aria-label="String encoding" value={encoding}
        onChange={event => setEncoding(event.target.value)}>
        <option value="">All encodings</option>
        {encodings.map(value => <option key={value}>{value}</option>)}
      </select>
      <label className="flex items-center gap-1">Min length
        <input type="number" value={minimum} min={0} placeholder="0" className="h-8 w-16 rounded border bg-background px-2"
          onChange={event => setMinimum(event.target.value)} />
      </label>
      <ScanForm key={scan.minimum + scan.encoding} scan={scan} busy={reading} onScan={wanted => void read(wanted)} />
    </>} actions={row => {
      const exact = tableAddress(row.vaddr);
      return onReferences && exact &&
        <button className="underline" onClick={() => onReferences(exact)}>References</button>;
    }} {...controls} />;
}
