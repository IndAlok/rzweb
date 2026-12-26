import { useState } from 'react';
import { Button, Dialog, DialogPanel, Field, Select } from '@/components/ui';
import { COPIED, CopyButton } from '@/components/ui/CopyButton';
import { useEngineData } from '@/hooks';
import { countText, rangeText } from '@/lib/hex/text';
import type { RizinInstance } from '@/lib/rizin';

const usual = ['md5', 'sha1', 'sha256', 'crc32'];

// the checksums of the selected bytes or of the whole file, as it is now.
export function Checksums({ rizin, revision, from, to, size, close }: { rizin: RizinInstance; revision: number; from: number; to: number; size: number; close: () => void }) {
  const selected = to - from > 1 && to - from < size;
  const [whole, setWhole] = useState(!selected);
  const [added, setAdded] = useState<string[]>([]);
  const { value: known } = useEngineData(rizin, 'algorithms', 0, async engine => (await engine.checksums()).known);
  const wanted = [...usual, ...added];
  const key = [whole, ...wanted].join(' ');
  const { value: found, last, error, loading } = useEngineData(rizin, key, revision,
    async engine => (await engine.checksums(whole ? { space: 'file', address: 0, length: size } : { space: 'file', address: from, length: to - from }, wanted)).found!.checksums);
  const rows = found ?? last;
  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel title="Checksums" text="Of the bytes as they are now, with your edits." actions={<Button onClick={close}>Close</Button>}>
        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bytes">{props => <Select {...props} value={whole ? 'file' : 'selection'} onChange={event => setWhole(event.target.value === 'file')}>
              {selected && <option value="selection">{rangeText(from, to)}</option>}
              <option value="file">Whole file, {countText(size)}</option>
            </Select>}</Field>
            <Field label="Add another">{props => <Select {...props} value="" disabled={!known} onChange={event => setAdded([...added, event.target.value])}>
              <option value="">Choose…</option>
              {known?.filter(({ name }) => !wanted.includes(name)).map(({ name, description }) => <option key={name} value={name}>{name === description ? name : `${name}, ${description}`}</option>)}
            </Select>}</Field>
          </div>
          {error && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{error}</p>}
          {loading && !rows && <p role="status">Calculating…</p>}
          {rows && <dl aria-label="Checksums" aria-busy={loading} className="grid gap-y-1.5">
            {rows.map(({ algorithm, value, usual }) => <div key={algorithm} className={`group/value grid grid-cols-[6rem_minmax(0,1fr)_auto] gap-x-3 ${COPIED}`}>
              <dt className="text-ink-2">{algorithm}</dt>
              <dd className="select-text text-xs leading-5 [overflow-wrap:anywhere]">
                <span translate="no" className="font-mono">{value}</span>
                {usual && <span className="block text-ink-2">Other tools show <span translate="no" className="font-mono">{usual}</span>. Rizin prints the bytes in reverse.</span>}
              </dd>
              <CopyButton name={algorithm} text={value} />
            </div>)}
          </dl>}
        </div>
      </DialogPanel>
    </Dialog>
  );
}
