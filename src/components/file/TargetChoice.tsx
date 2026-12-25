import { useEffect, useState, type ReactNode } from 'react';
import { RawRegions } from '@/components/file/RawRegions';
import { Field, Input, Select } from '@/components/ui';
import { useAnswer } from '@/hooks';
import type { RzwebContext } from '@/lib/rizin';
import { mappingNow } from '@/lib/rizin/contextStore';
import { placeText, reasonOf } from '@/lib/rizin/projectInfo';
import { automatic, draftOf, otherProcessor, type OpeningDraft } from '@/lib/rizin/rawMapping';
import type { TargetPreview } from '@/lib/rizin/targetPreview';
import { cn } from '@/lib/utils';
import { factLabels, factRows, type TargetFacts } from '../../../mcp/src/targetFacts';
import { targetLabel, targets } from '../../../mcp/src/target';

// its rows are there before their values, so that nothing below them moves.
export function FactTable({ detected, opened }: { detected?: TargetFacts; opened?: TargetFacts }) {
  const rows = detected ? factRows(detected, opened) : factLabels.map((label): [string, string, undefined] => [label, '', undefined]);
  return (
    <table aria-label={detected && 'File facts'} aria-hidden={!detected} className="w-full table-fixed text-left [overflow-wrap:anywhere]">
      <colgroup><col className="w-[124px]" /><col />{opened && <col />}</colgroup>
      <thead className={cn(!opened && 'sr-only')}>
        <tr><td />
          <th scope="col" className="pr-3 font-normal text-ink-2">Detected</th>
          {opened && <th scope="col" className="font-normal text-ink-2">Opens as</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, found, chosen]) => (
          <tr key={label} className={cn('align-top', label === 'Resources' && 'h-10')}>
            <th scope="row" className="pr-3 font-normal text-ink-2">{label}</th>
            <td translate="no" className="pr-3">{found}</td>
            {opened && <td className={chosen === undefined ? 'text-ink-3' : ''}>{chosen ?? 'As detected'}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface Props {
  draft: OpeningDraft;
  onChange: (change: Partial<OpeningDraft>) => void;
  preview: TargetPreview | null;
  // null for a file without one, nothing until it is known.
  ownBase?: string | null;
  // projects with a raw target.
  mapped: RzwebContext[];
  length: number;
  disabled: boolean;
  // stands beside the loader.
  children?: ReactNode;
}

export function TargetChoice({ draft, onChange, preview, ownBase, mapped, length, disabled, children }: Props) {
  const { loader, arch, cpu, bits, bigEndian, base, regions, entry, loadBase } = draft;
  const other = loader === otherProcessor;
  const processors = useAnswer(preview, other ? 'all' : null, engine => engine.listProcessors());
  const options = useAnswer(preview, other && arch ? arch : null, engine => engine.describeProcessor(arch));
  const known = processors?.value?.find(processor => processor.arch === arch);
  const found = options?.value;

  // why the mapping of a project could not be taken.
  const [refused, setRefused] = useState('');
  const take = async (id: string) => {
    setRefused('');
    try {
      onChange(draftOf(await mappingNow(id, length)));
    } catch (error) {
      setRefused(reasonOf(error));
    }
  };

  // starts with what rizin takes by itself.
  useEffect(() => {
    if (found && !bits) onChange({ bits: found.bits, bigEndian: found.bigEndian[0] ?? false });
  }, [found, bits, onChange]);

  const problem = processors?.problem ?? options?.problem;
  return (
    <fieldset disabled={disabled} className="grid min-w-0 gap-4">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,200px),1fr))] gap-x-4 gap-y-3">
        <Field label="Target profile">
          {about => <Select {...about} aria-label="Target profile" value={loader} onChange={event => onChange({ loader: Number(event.target.value) })}>
            <option value={automatic}>Automatic</option>
            <optgroup label="Raw bytes">
              {targets.map((target, index) => <option key={index} value={index}>{targetLabel(target)}</option>)}
              <option value={otherProcessor}>Another processor</option>
            </optgroup>
          </Select>}
        </Field>
        {loader === automatic && ownBase !== null && <Field label="Base address">
          {about => <Input {...about} aria-label="Base address" className="font-mono" value={loadBase} placeholder={ownBase}
            onChange={event => onChange({ loadBase: event.target.value })} />}
        </Field>}
        {loader !== automatic && <>
          <Field label="Raw base address">
            {about => <Input {...about} aria-label="Raw base address" className="font-mono" value={base} onChange={event => onChange({ base: event.target.value })} />}
          </Field>
          <Field label="Entry point">
            {about => <Input {...about} aria-label="Entry point" className="font-mono" value={entry} placeholder="Unknown" onChange={event => onChange({ entry: event.target.value })} />}
          </Field>
        </>}
        {other && <>
          <Field label="Processor" problem={problem}>
            {about => <Select {...about} aria-label="Processor" translate="no" value={arch} onChange={event => onChange({ arch: event.target.value, cpu: '', bits: 0 })}>
              <option value="">{processors ? 'Choose' : 'Loading…'}</option>
              {processors?.value?.map(processor => (
                <option key={processor.arch} value={processor.arch}>{processor.arch}: {processor.description}</option>
              ))}
            </Select>}
          </Field>
          {!!bits && known && <Field label="Bits">
            {about => <Select {...about} aria-label="Bits" value={bits} onChange={event => onChange({ bits: Number(event.target.value) })}>
              {known.bits.map(value => <option key={value} value={value}>{value}</option>)}
            </Select>}
          </Field>}
          {!!found?.cpus.length && <Field label="CPU">
            {about => <Select {...about} aria-label="CPU" translate="no" value={cpu} onChange={event => onChange({ cpu: event.target.value })}>
              <option value="">Default</option>
              {found.cpus.map(name => <option key={name} value={name}>{name}</option>)}
            </Select>}
          </Field>}
          {!!bits && !!found?.bigEndian.length && <Field label="Byte order">
            {about => <Select {...about} aria-label="Byte order" value={String(bigEndian)} onChange={event => onChange({ bigEndian: event.target.value === 'true' })}>
              {found.bigEndian.map(big => <option key={String(big)} value={String(big)}>{big ? 'Big endian' : 'Little endian'}</option>)}
            </Select>}
          </Field>}
        </>}
        {children}
        {mapped.length > 0 && <Field label="Use mapping from" problem={refused}>
          {about => <Select {...about} aria-label="Use mapping from" value="" onChange={event => void take(event.target.value)}>
            <option value="">Choose a project</option>
            {mapped.map(project => <option key={project.id} value={project.id}>{project.name}, {placeText(project)}</option>)}
          </Select>}
        </Field>}
      </div>
      {loader !== automatic && <RawRegions rows={regions} base={base} length={length} disabled={disabled}
        onChange={rows => onChange({ regions: rows })} />}
    </fieldset>
  );
}
