import { useEffect } from 'react';
import { RawRegions } from '@/components/file/RawRegions';
import { useAnswer } from '@/hooks';
import type { RzwebContext } from '@/lib/rizin';
import { placeText } from '@/lib/rizin/library';
import { automatic, draftOf, otherProcessor, type OpeningDraft } from '@/lib/rizin/rawMapping';
import type { TargetPreview } from '@/lib/rizin/targetPreview';
import { factRows, type TargetFacts } from '../../../mcp/src/targetFacts';
import { targetLabel, targets } from '../../../mcp/src/target';

export function FactTable({ detected, opened }: { detected: TargetFacts; opened?: TargetFacts }) {
  return (
    <table aria-label="File facts" className="w-full table-fixed text-left [overflow-wrap:anywhere]">
      <thead className="text-muted-foreground">
        <tr><td className="w-24" />
          <th scope="col" className="pr-3 font-normal">Detected</th>
          {opened && <th scope="col" className="font-normal">Opens as</th>}
        </tr>
      </thead>
      <tbody>
        {factRows(detected, opened).map(([label, found, chosen]) => (
          <tr key={label} className="align-top">
            <th scope="row" className="pr-3 font-medium">{label}</th>
            <td className="pr-3">{found}</td>
            {opened && <td className={chosen === undefined ? 'text-muted-foreground' : 'font-medium'}>{chosen ?? 'As detected'}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const box = 'rounded border bg-background p-1';

interface Props {
  draft: OpeningDraft;
  onChange: (change: Partial<OpeningDraft>) => void;
  preview: TargetPreview | null;
  ownBase?: string | null;
  // projects with a raw target.
  mapped: RzwebContext[];
  length: number;
  disabled: boolean;
}

export function TargetChoice({ draft, onChange, preview, ownBase, mapped, length, disabled }: Props) {
  const { loader, arch, cpu, bits, bigEndian, base, regions, loadBase } = draft;
  const other = loader === otherProcessor;
  const processors = useAnswer(preview, other ? 'all' : null, engine => engine.listProcessors());
  const options = useAnswer(preview, other && arch ? arch : null, engine => engine.describeProcessor(arch));
  const known = processors?.value?.find(processor => processor.arch === arch);
  const found = options?.value;

  // starts with what rizin takes by itself.
  useEffect(() => {
    if (found && !bits) onChange({ bits: found.bits, bigEndian: found.bigEndian[0] ?? false });
  }, [found, bits, onChange]);

  const problem = processors?.problem ?? options?.problem;
  return (
    <fieldset disabled={disabled} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <label>Loader{' '}
          <select aria-label="Target profile" className={box} value={loader}
            onChange={event => onChange({ loader: Number(event.target.value) })}>
            <option value={automatic}>Automatic</option>
            {targets.map((target, index) => <option key={index} value={index}>Raw · {targetLabel(target)}</option>)}
            <option value={otherProcessor}>Raw · Another processor</option>
          </select>
        </label>
        {loader === automatic && ownBase && <label>Base address{' '}
          <input aria-label="Base address" className={'w-40 font-mono ' + box} value={loadBase} placeholder={ownBase}
            onChange={event => onChange({ loadBase: event.target.value })} />
        </label>}
        {loader !== automatic && <label>Map at{' '}
          <input aria-label="Raw base address" className={'w-32 font-mono ' + box} value={base}
            onChange={event => onChange({ base: event.target.value })} />
        </label>}
        {mapped.length > 0 && <label>Use mapping from{' '}
          <select aria-label="Use mapping from" className={'max-w-64 ' + box} value=""
            onChange={event => onChange(draftOf(mapped.find(({ id }) => id === event.target.value)))}>
            <option value="">Choose a project</option>
            {mapped.map(project => <option key={project.id} value={project.id}>{project.name} · {placeText(project)}</option>)}
          </select>
        </label>}
      </div>
      {other && <div className="flex flex-wrap items-center gap-2">
        <label>Processor{' '}
          <select aria-label="Processor" className={'max-w-64 ' + box} value={arch}
            onChange={event => onChange({ arch: event.target.value, cpu: '', bits: 0 })}>
            <option value="">{processors ? 'Choose' : 'Loading…'}</option>
            {processors?.value?.map(processor => (
              <option key={processor.arch} value={processor.arch}>{processor.arch} · {processor.description}</option>
            ))}
          </select>
        </label>
        {!!bits && known && <label>Bits{' '}
          <select aria-label="Bits" className={box} value={bits} onChange={event => onChange({ bits: Number(event.target.value) })}>
            {known.bits.map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>}
        {!!found?.cpus.length && <label>CPU{' '}
          <select aria-label="CPU" className={box} value={cpu} onChange={event => onChange({ cpu: event.target.value })}>
            <option value="">Default</option>
            {found.cpus.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>}
        {!!bits && !!found?.bigEndian.length && <label>Byte order{' '}
          <select aria-label="Byte order" className={box} value={String(bigEndian)}
            onChange={event => onChange({ bigEndian: event.target.value === 'true' })}>
            {found.bigEndian.map(big => <option key={String(big)} value={String(big)}>{big ? 'Big endian' : 'Little endian'}</option>)}
          </select>
        </label>}
      </div>}
      {problem && <p role="alert" className="text-destructive">{problem}</p>}
      {loader !== automatic && <RawRegions rows={regions} base={base} length={length} disabled={disabled}
        onChange={rows => onChange({ regions: rows })} />}
    </fieldset>
  );
}
