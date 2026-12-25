import { useEffect, useRef, useState } from 'react';
import type { FormatReading, FormatSource } from '../../../mcp/src/formatDescriptions';
import { Button, Dialog, DialogPanel, Field, Input, Select } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { readFormat } from '@/lib/rizin/formats';
import { reasonOf } from '@/lib/rizin/library';
import { copyText } from '@/lib/copy';
import { formatAddressShort } from '@/lib/utils/format';

// reads a record at an address the way a format description says.
export function FormatReader({ rizin, address, close }: { rizin: RizinInstance; address: Address; close: () => void }) {
  const [sources, setSources] = useState<FormatSource[]>();
  const [source, setSource] = useState('');
  const [name, setName] = useState('');
  const [at, setAt] = useState(formatAddressShort(address));
  const [reading, setReading] = useState<FormatReading>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const running = useRef<AbortController | null>(null);

  useEffect(() => {
    const listing = new AbortController();
    readFormat(rizin, {}, listing.signal).then(found => {
      if (listing.signal.aborted) return;
      const listed = found as FormatSource[];
      setSources(listed);
      setSource(listed[0]?.source ?? '');
      setName(listed[0]?.formats[0].name ?? '');
    }, reason => { if (!listing.signal.aborted) setError(reasonOf(reason)); });
    return () => {
      listing.abort();
      running.current?.abort();
    };
  }, [rizin]);

  const formats = sources?.find(entry => entry.source === source)?.formats ?? [];
  const read = async () => {
    const asked = running.current = new AbortController();
    setBusy(true);
    setError('');
    setReading(undefined);
    try {
      const found = await readFormat(rizin, { source, name, address: at.trim() }, asked.signal);
      if (!asked.signal.aborted) setReading(found as FormatReading);
    } catch (reason) {
      if (!asked.signal.aborted) setError(reasonOf(reason));
    } finally {
      if (!asked.signal.aborted) setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel width="lg" title="Read as a format" submit={() => { if (name && !busy) void read(); }}
        text="Rizin brings descriptions of file headers and other records. A format file that you add beside the program is listed too. The project stays as it is."
        actions={<>
          {reading && <Button type="button" variant="outline" onClick={() => void copyText(reading.text, 'the record')}>Copy record</Button>}
          <Button type="submit" disabled={!name || !at.trim() || busy}>{busy ? 'Reading…' : 'Read'}</Button>
        </>}>
        <div className="grid gap-3">
          {!sources && !error && <p role="status">Reading the formats…</p>}
          {sources && <div className="grid gap-3 sm:grid-cols-3">
            <Field label="From">{props => <Select {...props} autoFocus value={source} disabled={busy} onChange={event => {
              setSource(event.target.value);
              setName(sources.find(entry => entry.source === event.target.value)!.formats[0].name);
            }}>{sources.map(entry => <option key={entry.source}>{entry.source}</option>)}</Select>}</Field>
            <Field label="Format">{props => <Select {...props} value={name} disabled={busy} onChange={event => setName(event.target.value)}>
              {formats.map(format => <option key={format.name}>{format.name}</option>)}</Select>}</Field>
            <Field label="Address">{props => <Input {...props} className="font-mono" value={at} disabled={busy} autoComplete="off" spellCheck={false} onChange={event => setAt(event.target.value)} />}</Field>
          </div>}
          {error && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{error}</p>}
          {reading && <section aria-label="Record" className="grid gap-1.5">
            <p role="status">{reading.name} at <span className="font-mono text-xs">{reading.address}</span>, {reading.size} {reading.size === 1 ? 'byte' : 'bytes'}</p>
            <pre translate="no" tabIndex={0} aria-label="Fields" className="overflow-x-auto border-y border-rule py-2 font-mono text-xs">{reading.text.split('\n').map((line, i) => <span key={i}><VisibleText text={line} />{'\n'}</span>)}</pre>
          </section>}
        </div>
      </DialogPanel>
    </Dialog>
  );
}
