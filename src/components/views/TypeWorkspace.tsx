import { useEffect, useRef, useState } from 'react';
import { useFocusKept } from '@/hooks';
import { asTyped } from '@/lib/asTyped';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { closeGaps, joinHeaders, type HeaderFile } from '../../../mcp/src/headerText';
import { headerByteLimit, listNames, listTaken, namedType, type TypeCategory, type TypeEdit } from '../../../mcp/src/typeWorkspace';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { readTable } from '@/lib/rizin/records';
import { formatAddressShort, stripAnsi } from '@/lib/utils/format';
import type { RizinInstance } from '@/lib/rizin';
import { Button, Dialog, DialogPanel, Field, Input } from '@/components/ui';
import { reasonOf } from '@/lib/reasons';
import { cn } from '@/lib/utils';
import { HiddenNote } from '@/components/ui/HiddenNote';
import { visibleText } from '@/lib/visibleText';
import { downloadBytes } from '@/lib/utils/download';
import { TypedAddressForm } from './TypedAddressForm';

export type TypeSelection = { category: TypeCategory; name: string } | 'import';

interface Props {
  rizin: RizinInstance;
  selection: TypeSelection;
  address: Address;
  close: () => void;
  onEdit: (next?: TypeSelection) => void;
}

type TypeInfo = Awaited<ReturnType<RizinInstance['inspectType']>>;
interface Problem { at: 'type' | 'headers' | 'source' | 'definition' | 'address' | 'name'; text: string }
type Member = NonNullable<TypeInfo['layout']>[number];

const place = ({ offset, bit }: Member) => offset === null ? '?' : bit === undefined ? offset : offset + ', bit ' + bit;
const spelled = ({ record: { kind }, name }: TypeInfo) => (/^(?:struct|union|enum)$/.test(String(kind)) ? kind + ' ' : '') + name;
const row = 'flex flex-wrap items-end gap-2 border-t border-rule pt-3';
const extent = ({ size, bits }: Member) => bits === undefined ? size ?? '?' : bits + (bits === 1 ? ' bit' : ' bits');

export function TypeWorkspace({ rizin, selection, address, close, onEdit }: Props) {
  const current = selection !== 'import' ? selection : null;
  const [info, setInfo] = useState<TypeInfo>();
  const [kept, setKept] = useState<{ name: string; type: string; addr: string }>();
  const [location, setLocation] = useState(formatAddressShort(address));
  const [source, setSource] = useState('');
  const [headers, setHeaders] = useState<HeaderFile[]>([]);
  const [leftOut, setLeftOut] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useFocusKept(busy);
  const [problem, setProblem] = useState<Problem>();
  const picker = useRef<HTMLInputElement>(null);
  const [newName, setNewName] = useState('');
  const [definition, setDefinition] = useState<string>();
  const target = info?.target && namedType(info.target);
  const editType = current?.category === 'type' && rizin.hasApplyProject;
  const editable = editType && /^\w+$/.test(current.name) && rizin.hasHeaderImport;
  const failed = (at: Problem['at'], error: unknown) => setProblem({ at, text: reasonOf(error) });
  useEffect(() => {
    if (!current) return;
    let active = true;
    setProblem(undefined);
    void rizin.inspectType(current.category, current.name).then(
      result => { if (active) setInfo(result); },
      error => { if (active) failed('type', error); },
    );
    return () => { active = false; };
  }, [current, rizin]);

  // headers from several folders are picked one after another.
  async function openHeaders(picked: File[]) {
    setProblem(undefined);
    try {
      const read = await Promise.all(picked.map(async file => {
        if (file.size > headerByteLimit) throw new Error('Choose headers up to 64 KiB.');
        const bytes = await file.arrayBuffer();
        try {
          return { name: file.name, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) };
        } catch {
          throw new Error(file.name + ' is not UTF-8 text.');
        }
      }));
      const files = [...headers.filter(({ name }) => !read.some(file => file.name === name)), ...read];
      setHeaders(files);
      const joined = joinHeaders(files);
      setSource(closeGaps(joined.source));
      setLeftOut(joined.leftOut);
    } catch (error) {
      failed('headers', error);
    }
  }

  async function edit(change: TypeEdit) {
    setProblem(undefined);
    try {
      setBusy(true);
      const receipt = await rizin.editType(change);
      if (receipt.needsConfirm) {
        const [question, accept] = {
          import: ['Replace the definitions that differ?', 'Replace'],
          rename: ['Use the new name there too?', 'Rename everywhere'],
          replace: ['Change them too?', 'Change everywhere'],
          remove: ['They will show unknown_t instead. Remove it anyway?', 'Remove'],
        }[change.kind];
        if (await confirmed(change.kind === 'import' ? listTaken(receipt) : change.name + ' is used by ' + listNames(receipt) + '.', { accept, text: question, danger: change.kind === 'remove' }))
          await edit({ ...change, confirm: true });
        return;
      }
      if (!receipt.changed) {
        toast.info('The type database is unchanged.');
        return;
      }
      toast.success(change.kind === 'import'
        ? 'Imported ' + receipt.types.length + ' type records, ' + receipt.callables.length + ' callable records'
        : 'Type database updated', { description: [
          receipt.left_out && 'Without ' + receipt.left_out.join(', ') + '.',
          receipt.realigned && 'In ' + receipt.realigned.join(', ') + ' the members behind the first changed one follow the usual alignment now, not the debug information.',
        ].filter(Boolean).join(' ') || undefined });
      setDefinition(undefined);
      onEdit(change.kind === 'rename' ? { category: 'type', name: change.next }
        : change.kind === 'replace' ? { category: 'type', name: change.name } : undefined);
    } catch (error) {
      failed(({ import: 'source', replace: 'definition', rename: 'name', remove: 'type' } as const)[change.kind], error);
    } finally {
      setBusy(false);
    }
  }
  async function preview() {
    if (!current) return;
    const at = addressValue(location.trim());
    if (at == null) {
      failed('address', 'Enter an exact decimal or hexadecimal address.');
      return;
    }
    try {
      setBusy(true);
      setProblem(undefined);
      const next = await rizin.inspectType(current.category, current.name, at);
      const typed = readTable('avglj', await rizin.executeCommandDetailed('avglj')) as NonNullable<typeof kept>[];
      setKept(typed.find(({ addr }) => addr === next.address));
      setInfo(next);
    } catch (error) {
      failed('address', error);
    } finally {
      setBusy(false);
    }
  }

  const alert = (at: Problem['at']) => problem?.at === at && <p role="alert" className="basis-full text-danger [overflow-wrap:anywhere]">{problem.text}</p>;
  const declared = stripAnsi(info?.declaration ?? '').trim();
  const written = current ? definition !== undefined && definition.trim() !== declared : !!source.trim();
  const discards = async () => !written || confirmed('Discard these declarations?', { accept: 'Discard', danger: true, text: 'They are not in the project yet.' });
  const leave = async () => { if (!busy && await discards()) close(); };
  const onOpenChange = (next: boolean) => { if (!next) void leave(); };

  if (!current) return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogPanel title="Import C declarations" text="Open headers or write C declarations. Review them before you add them to this project." width="lg"
        className="grid content-start gap-3" submit={() => void edit({ kind: 'import', source })}
        actions={<>
          {!rizin.hasHeaderImport && <p className="mr-auto min-w-0 flex-1 text-xs text-ink-2 max-sm:basis-full">This engine cannot check C declarations. Install a newer one to import them.</p>}
          <Button type="button" variant="outline" disabled={busy} onClick={() => void leave()}>Cancel</Button>
          <Button type="submit" disabled={busy || !source.trim() || !rizin.hasHeaderImport}>{busy ? 'Importing…' : 'Import declarations'}</Button>
        </>}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => picker.current!.click()}>Open headers</Button>
          <input ref={picker} type="file" aria-label="Header files" multiple accept=".h,.hh,.hpp,.c,.txt,text/plain" disabled={busy} className="hidden" onChange={event => {
            const picked = [...event.target.files ?? []];
            event.target.value = '';
            if (picked.length) void openHeaders(picked);
          }} />
          {headers.length > 0 ? <>
            <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">Opened {headers.map(({ name }) => visibleText(name)).join(', ')}</p>
            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => {
              setHeaders([]);
              setLeftOut([]);
              setSource('');
              setProblem(undefined);
            }}>Start over</Button>
          </> : <p className="min-w-0 flex-1 text-ink-2">Choose a header together with the ones it includes.</p>}
          {alert('headers')}
        </div>
        {leftOut.length > 0 && <p className="text-ink-2 [overflow-wrap:anywhere]">
          Without {leftOut.join(', ')}. Rizin has the usual types of system headers itself.
        </p>}
        <Field label="C declarations" problem={problem?.at === 'source' && problem.text}>
          {props => <textarea {...props} {...asTyped} required rows={14} maxLength={headerByteLimit} disabled={busy} translate="no"
            className="field w-full font-mono text-xs leading-5 low:!h-[60vh]" value={source} onChange={event => setSource(event.target.value)} />}
        </Field>
        <HiddenNote text={source} />
      </DialogPanel>
    </Dialog>
  );

  if (definition !== undefined) return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogPanel title={<span translate="no" className="font-mono">{visibleText(current.name)}</span>} text="Types that use this one follow the new definition." width="lg"
        submit={() => void edit({ kind: 'replace', name: current.name, source: definition })}
        actions={<>
          <Button type="button" variant="outline" disabled={busy} onClick={async () => {
            if (!await discards()) return;
            setDefinition(undefined);
            setProblem(undefined);
          }}>Cancel</Button>
          <Button type="submit" disabled={busy || !definition.trim()}>{busy ? 'Saving…' : 'Save definition'}</Button>
        </>}>
        <Field label={'Definition of ' + current.name + ' in C'} problem={problem?.text}>
          {props => <textarea {...props} {...asTyped} autoFocus required rows={14} maxLength={headerByteLimit} disabled={busy} translate="no"
            placeholder={'typedef unsigned int ' + current.name + ';'}
            className="field w-full font-mono text-xs leading-5 low:!h-[60vh]" value={definition} onChange={event => setDefinition(event.target.value)} />}
        </Field>
        <HiddenNote text={definition} />
      </DialogPanel>
    </Dialog>
  );

  const block = 'scroll-edges max-h-64 overflow-auto low:max-h-none';
  const cell = 'py-0.5 pr-4 align-top';
  const heads = (names: string[]) => <thead><tr className="text-ink-2">{names.map(name => <th key={name} scope="col" className={cell + ' font-normal'}>{name}</th>)}</tr></thead>;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogPanel title={<span translate="no" className="font-mono">{visibleText(current.name)}</span>} text="From the active Rizin type database." width="lg"
        className="space-y-3"
        actions={info && <>
          {editType && <Button variant="outline" className="mr-auto" disabled={busy} onClick={async () => {
            if (await confirmed('Remove type ' + current.name + ' from this project?', { accept: 'Remove', danger: true, text: 'The other types stay.' })) void edit({ kind: 'remove', name: current.name });
          }}>Remove type</Button>}
          <Button variant="outline" onClick={() => downloadBytes(
            new TextEncoder().encode(JSON.stringify(info, null, 2)), 'type-details.json')}>Export type details</Button>
          {editable && <Button disabled={busy} onClick={() => {
            setProblem(undefined);
            setDefinition(declared);
          }}>Edit definition</Button>}
        </>}>
        {!info && !problem && <p role="status">Reading types…</p>}
        {alert('type')}
        {info && <>
          {info.declaration && <pre translate="no" tabIndex={0} role="region" aria-label="Definition" className={cn(block, 'whitespace-pre-wrap font-mono text-xs leading-5 [overflow-wrap:anywhere]')}>
            {declared}
          </pre>}
          {target && <p>Defined as <span translate="no" className="font-mono text-xs [overflow-wrap:anywhere]">{info.target}</span>{' '}
            <Button variant="outline" size="sm" className="max-w-full" title={target} disabled={busy} onClick={() => onEdit({ category: 'type', name: target })}>
              <span className="truncate">Open {target}</span>
            </Button>
          </p>}
          <div className="border-t border-rule pt-3">
            {info.layout ? <>
              <div tabIndex={0} role="region" aria-label="Fields" className={block}>
                <table aria-label="Type from Rizin" className="w-full text-left text-xs leading-5">
                  {heads(['Offset', 'Size', 'Name', 'Type'])}
                  <tbody translate="no" className="font-mono">{info.layout.map((member, i) => <tr key={i}>
                    <td className={cell}>{place(member)}</td><td className={cell}>{extent(member)}</td>
                    <td className={cell + ' [overflow-wrap:anywhere]'}>{member.name}</td><td className="py-0.5 align-top [overflow-wrap:anywhere]">{member.type}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              <p className="pt-1.5">{info.size ?? 'Unknown number of'} bytes, aligned to {info.align}, {String(info.record.kind)}</p>
              <p className="text-ink-2">Offsets and sizes in bytes, {info.offsets === 'debug information' ? 'from debug information' : 'placed with the usual alignment of this target'}.</p>
            </> : <>
              <pre aria-label="Type from Rizin" translate="no" tabIndex={0} role="region" className={cn(block, 'whitespace-pre-wrap font-mono text-xs leading-5 [overflow-wrap:anywhere]')}>
                {JSON.stringify(info.members ?? info.record, null, 2)}
              </pre>
              {typeof info.record.size === 'number' && <p className="pt-1.5">{info.record.size} bits, {String(info.record.kind)}</p>}
            </>}
          </div>
          {current.category === 'type' && <form className={row} onSubmit={event => {
            event.preventDefault();
            void preview();
          }}>
            <Field label="Preview at virtual address" className="flex-1">
              {props => <Input {...props} {...asTyped} aria-invalid={problem?.at === 'address' || undefined} className="font-mono" value={location} onChange={event => setLocation(event.target.value)} disabled={busy} />}
            </Field>
            <Button variant="outline" type="submit" disabled={busy}>Preview type</Button>
            {alert('address')}
          </form>}
          {info.values ? <div tabIndex={0} role="region" aria-label="Values" className={block}>
            <table aria-label="Mapped type values" className="w-full text-left text-xs leading-5">
              {heads(['Offset', 'Name', 'Value'])}
              <tbody translate="no" className="font-mono">{info.values.map((member, i) => <tr key={i}>
                <td className={cell}>{place(member)}</td><td className={cell + ' [overflow-wrap:anywhere]'}>{member.name}</td><td className="break-all py-0.5 align-top">{member.value}</td>
              </tr>)}</tbody>
            </table>
          </div> : info.overlay && <pre aria-label="Mapped type values" translate="no" tabIndex={0} role="region" className={cn(block, 'whitespace-pre-wrap font-mono text-xs leading-5')}>
            {stripAnsi(info.overlay)}
          </pre>}
          {info.address && rizin.hasApplyProject && <TypedAddressForm key={info.address}
            rizin={rizin} address={info.address} type={spelled(info)} kept={kept} onEdit={() => void preview()} />}
          {editType && <form className={row} onSubmit={event => {
            event.preventDefault();
            void edit({ kind: 'rename', name: current.name, next: newName.trim() });
          }}>
            <Field label="New type name" className="flex-1">
              {props => <Input {...props} {...asTyped} aria-invalid={problem?.at === 'name' || undefined} className="font-mono" value={newName} onChange={event => setNewName(event.target.value)} required maxLength={120} disabled={busy} />}
            </Field>
            <Button type="submit" variant="outline" disabled={busy}>Rename type</Button>
            {alert('name')}
          </form>}
        </>}
      </DialogPanel>
    </Dialog>
  );
}
