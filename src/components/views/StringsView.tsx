import type { Address } from '@/lib/rizin/analysisModel';
import { useMemo, useState } from 'react';
import { reasonOf } from '@/lib/reasons';
import { toast } from '@/lib/toast';
import { Button, Input, Select } from '@/components/ui';
import { DataTable, type DataColumn, type TableControls } from '@/components/ui/DataTable';
import { useKept } from '@/hooks';
import { onlyGuesses, useGuesses } from './Guesses';
import type { RzString } from '@/types/rizin';
import { fileOffset, tableAddress, whyNoAddress } from '@/lib/rizin/tableData';
import { longestMinimum, standardScan, stringEncodings, type StringScan } from '../../../mcp/src/stringScan';

interface StringsProps extends TableControls {
  strings: RzString[];
  imageSize: number;
  onReload: (scan?: StringScan) => Promise<unknown>;
  onReferences?: (address: Address) => void;
  onAsk?: (address: Address) => void;
}

const isGuess = (row: RzString) => row.guess;

function ScanForm({ scan, busy, onScan }: { scan: StringScan; busy: boolean; onScan: (scan: StringScan) => void }) {
  const [minimum, setMinimum] = useState(String(scan.minimum));
  const [encoding, setEncoding] = useState(scan.encoding);
  return <form className="flex flex-wrap items-center gap-x-1.5 gap-y-1.5" onSubmit={event => {
    event.preventDefault();
    onScan({ minimum: Number(minimum), encoding });
  }}>
    <label className="flex items-center gap-1.5">Read strings of
      <Input type="number" aria-label="Shortest string to read" value={minimum} min={1} max={longestMinimum} required className="sm w-12" onChange={event => setMinimum(event.target.value)} />
      or more characters</label>
    <label className="flex items-center gap-1.5">as
      <Select className="sm" aria-label="Read strings as" value={encoding} onChange={event => setEncoding(event.target.value)}>
        {stringEncodings.map(name => <option key={name} value={name}>{name === 'guess' ? 'any encoding' : name}</option>)}
      </Select>
    </label>
    <Button type="submit" variant="outline" size="sm" disabled={busy}>Read again</Button>
    <p className="text-ink-2">Rizin reads ASCII, UTF-8, UTF-16, UTF-32 and EBCDIC, but not Latin-1, windows-1251, Shift-JIS, GBK, Big5 or EUC-KR. Select the bytes of such a text in Hex and the inspector reads it.</p>
  </form>;
}

export function StringsView({ strings, imageSize, onReferences, onAsk, state, onReload, ...controls }: StringsProps) {
  const [wantedEncoding, setEncoding] = useKept('String encoding', '');
  const [minimum, setMinimum] = useKept('String length', '');
  const [reading, setReading] = useState(false);
  const scan = state?.scan ?? standardScan;
  const read = async (wanted: StringScan) => {
    setReading(true);
    try {
      await onReload(wanted);
    } catch (error) {
      toast.error('Strings not read again', { description: reasonOf(error) });
    } finally {
      setReading(false);
    }
  };
  const encodings = useMemo(() => [...new Set(strings.map(item => item.type).filter(Boolean))].sort(), [strings]);
  // a list read in another encoding lacks the chosen one.
  const encoding = encodings.includes(wantedEncoding) ? wantedEncoding : '';
  const chosen = useMemo(() => strings.filter(row => (!encoding || row.type === encoding)
    && (!minimum || row.length >= Number(minimum))), [strings, encoding, minimum]);
  const { rows, hidden, control } = useGuesses(chosen, isGuess);
  const columns = useMemo<DataColumn<RzString>[]>(() => [
    { title: 'Virtual address', kind: 'address', value: row => row.vaddr, missing: whyNoAddress },
    { title: 'String', main: true, tone: 'text-text', value: row => row.string },
    { title: 'File offset', kind: 'file', value: row => fileOffset(row.paddr, imageSize) },
    { title: 'Length', kind: 'number', value: row => row.length },
    { title: 'Bytes', kind: 'number', value: row => row.size },
    { title: 'Encoding', value: row => row.type },
    { title: 'Section', value: row => row.section },
  ], [imageSize]);
  return <DataTable title="Strings" noun={['string', 'strings']} rows={rows} columns={columns} empty={hidden ? onlyGuesses : 'This file has no strings of this length.'}
    options={{ Encoding: encoding, 'Min length': minimum, 'Read strings of': scan.minimum + ' or more characters', 'Read strings as': scan.encoding, 'Hidden guesses': hidden || undefined }}
    state={reading ? { ...state, status: 'loading', message: 'Reading the strings again…' } : state} onReload={onReload}
    tools={<><Select className="sm" aria-label="String encoding" value={encoding} onChange={event => setEncoding(event.target.value)}>
      <option value="">All encodings</option>
      {encodings.map(value => <option key={value}>{value}</option>)}
    </Select>{control}</>}
    form={<div className="flex flex-wrap items-center gap-x-6 gap-y-1.5">
      <label className="flex items-center gap-1.5">Min length
        <Input type="number" value={minimum} min={0} placeholder="0" className="sm w-12" onChange={event => setMinimum(event.target.value)} />
      </label>
      <ScanForm key={scan.minimum + scan.encoding} scan={scan} busy={reading} onScan={wanted => void read(wanted)} />
    </div>}
    menu={row => {
      const address = tableAddress(row.vaddr);
      return address ? [...onReferences ? [{ label: 'References', run: () => onReferences(address) }] : [], ...onAsk ? [{ label: 'Ask about this', run: () => onAsk(address) }] : []] : [];
    }} {...controls} />;
}
