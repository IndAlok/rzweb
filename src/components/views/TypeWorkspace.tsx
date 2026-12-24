import { useEffect, useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { joinHeaders, type HeaderFile } from '../../../mcp/src/headerText';
import { headerByteLimit, listNames, namedType, type TypeCategory, type TypeEdit } from '../../../mcp/src/typeWorkspace';
import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { readTable } from '@/lib/rizin/records';
import { formatAddressShort, stripAnsi } from '@/lib/utils/format';
import type { RizinInstance } from '@/lib/rizin';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from '@/components/ui';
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
type Member = NonNullable<TypeInfo['layout']>[number];

const place = ({ offset, bit }: Member) => offset === null ? '?' : bit === undefined ? offset : offset + ', bit ' + bit;
const spelled = ({ record: { kind }, name }: TypeInfo) => (/^(?:struct|union|enum)$/.test(String(kind)) ? kind + ' ' : '') + name;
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
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [definition, setDefinition] = useState<string>();
  const target = info?.target && namedType(info.target);
  const editable = current?.category === 'type' && /^\w+$/.test(current.name) && rizin.hasApplyProject && rizin.hasHeaderImport;
  useEffect(() => {
    if (!current) return;
    let active = true;
    setError('');
    void rizin.inspectType(current.category, current.name).then(
      result => { if (active) setInfo(result); },
      error => { if (active) setError(error instanceof Error ? error.message : String(error)); },
    );
    return () => { active = false; };
  }, [current, rizin]);

  // headers from several folders are opened one after the other.
  async function openHeaders(picked: File[]) {
    setError('');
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
      setSource(joined.source.replace(/(?:[ \t]*\n){3,}/g, '\n\n').trim() + '\n');
      setLeftOut(joined.leftOut);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }

  async function edit(change: TypeEdit) {
    setError('');
    try {
      setBusy(true);
      const receipt = await rizin.editType(change);
      if (receipt.needsConfirm && change.kind !== 'import') {
        const [question, accept] = {
          rename: ['Use the new name there too?', 'Rename everywhere'],
          replace: ['Change them too?', 'Change everywhere'],
          remove: ['They will show unknown_t instead. Remove it anyway?', 'Remove'],
        }[change.kind];
        if (await confirmed(change.name + ' is used by ' + listNames(receipt) + '.', { accept, text: question, danger: change.kind === 'remove' }))
          await edit({ ...change, confirm: true });
        return;
      }
      if (!receipt.changed) {
        toast.info('The type database is unchanged.');
        return;
      }
      toast.success(change.kind === 'import'
        ? 'Imported C declarations · ' + receipt.types.length + ' type records, ' + receipt.callables.length + ' callable records'
        : 'Type database updated', { description: receipt.left_out && 'Without ' + receipt.left_out.join(', ') });
      setDefinition(undefined);
      onEdit(change.kind === 'rename' ? { category: 'type', name: change.next }
        : change.kind === 'replace' ? { category: 'type', name: change.name } : undefined);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  async function preview() {
    if (!current) return;
    const at = addressValue(location.trim());
    if (at == null) {
      setError('Enter an exact decimal or hexadecimal address.');
      return;
    }
    try {
      setBusy(true);
      setError('');
      const next = await rizin.inspectType(current.category, current.name, at);
      const typed = readTable('avglj', await rizin.executeCommandDetailed('avglj')) as NonNullable<typeof kept>[];
      setKept(typed.find(({ addr }) => addr === next.address));
      setInfo(next);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={next => { if (!next && !busy) close(); }}>
      <DialogContent className="max-h-[85dvh] w-[96vw] max-w-3xl overflow-auto">
        <DialogHeader>
          <DialogTitle>{current?.name ?? 'Import C declarations'}</DialogTitle>
          <DialogDescription>{current ? 'From the active Rizin type database.' :
            'Open headers or write C declarations. Review them before you add them to this project.'}</DialogDescription>
        </DialogHeader>
        {current ? <>
          {!info && !error && <p role="status" className="text-sm">Reading types…</p>}
          {info && <div className="min-w-0 space-y-2 text-sm">
            {definition !== undefined ? <form className="space-y-2" onSubmit={event => {
              event.preventDefault();
              void edit({ kind: 'replace', name: current.name, source: definition });
            }}>
              <label className="block text-xs">Definition of {current.name} in C
                <textarea required autoFocus rows={8} maxLength={headerByteLimit} disabled={busy}
                  placeholder={'typedef unsigned int ' + current.name + ';'}
                  className="mt-1 w-full rounded border bg-background p-2 font-mono"
                  value={definition} onChange={event => setDefinition(event.target.value)} />
              </label>
              <Button type="submit" size="sm" disabled={busy || !definition.trim()}>{busy ? 'Saving…' : 'Save definition'}</Button>{' '}
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDefinition(undefined)}>Cancel</Button>
            </form> : <>
              {info.declaration && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded border p-2 text-xs">
                {stripAnsi(info.declaration)}
              </pre>}
              {editable && <Button size="sm" variant="outline" disabled={busy}
                onClick={() => setDefinition(stripAnsi(info.declaration ?? '').trim())}>Edit definition</Button>}
            </>}
            {target && <p>Defined as <span className="font-mono">{info.target}</span>{' '}
              <Button variant="outline" size="sm" className="max-w-full" title={target} disabled={busy} onClick={() => onEdit({ category: 'type', name: target })}>
                <span className="truncate">Open {target}</span>
              </Button>
            </p>}
            {info.layout ? <div className="max-h-52 overflow-auto rounded border p-2 text-xs">
              <table aria-label="Native type record" className="w-full text-left">
                <thead><tr><th scope="col">Offset</th><th scope="col">Size</th><th scope="col">Name</th><th scope="col">Type</th></tr></thead>
                <tbody>{info.layout.map((member, i) => <tr key={i} className="border-t font-mono">
                  <td className="py-1">{place(member)}</td><td>{extent(member)}</td><td>{member.name}</td><td>{member.type}</td>
                </tr>)}</tbody>
              </table>
              <p className="pt-1 text-muted-foreground">Offsets and sizes in bytes, {info.offsets === 'debug information' ? 'from debug information' : 'placed with the usual alignment of this target'}.</p>
            </div> : <pre aria-label="Native type record" className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">
              {JSON.stringify(info.members ?? info.record, null, 2)}
            </pre>}
            {info.layout ? <p>{info.size ?? 'Unknown number of'} bytes, aligned to {info.align} · {String(info.record.kind)}</p>
              : typeof info.record.size === 'number' && <p>{info.record.size} bits · {String(info.record.kind)}</p>}
            {current.category === 'type' && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
              event.preventDefault();
              void preview();
            }}>
              <label className="flex-1 text-xs">Preview at virtual address
                <Input className="h-8 font-mono" value={location} onChange={event => setLocation(event.target.value)} disabled={busy} />
              </label>
              <Button variant="outline" size="sm" type="submit" disabled={busy}>Preview type</Button>
            </form>}
            {info.values ? <div className="max-h-48 overflow-auto rounded border p-2 text-xs">
              <table aria-label="Mapped type values" className="w-full text-left font-mono">
                <thead className="font-sans"><tr><th scope="col">Offset</th><th scope="col">Name</th><th scope="col">Value</th></tr></thead>
                <tbody>{info.values.map((member, i) => <tr key={i} className="border-t">
                  <td className="py-1">{place(member)}</td><td>{member.name}</td><td className="break-all">{member.value}</td>
                </tr>)}</tbody>
              </table>
            </div> : info.overlay && <pre aria-label="Mapped type values" className="max-h-48 overflow-auto whitespace-pre-wrap rounded border p-2 text-xs">
              {stripAnsi(info.overlay)}
            </pre>}
            {info.address && rizin.hasApplyProject && <TypedAddressForm key={info.address + kept?.name + kept?.type}
              rizin={rizin} address={info.address} type={spelled(info)} kept={kept} onEdit={() => void preview()} />}
            <Button size="sm" variant="outline" onClick={() => downloadBytes(
              new TextEncoder().encode(JSON.stringify(info, null, 2)), 'type-details.json')}>Export type details</Button>
          </div>}
          {current.category === 'type' && info && rizin.hasApplyProject && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
            event.preventDefault();
            void edit({ kind: 'rename', name: current.name, next: newName.trim() });
          }}>
            <label className="flex-1 text-xs">New type name
              <Input className="h-8" value={newName} onChange={event => setNewName(event.target.value)} required maxLength={120} disabled={busy} />
            </label>
            <Button type="submit" size="sm" variant="outline" disabled={busy}>Rename type</Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={async () => {
              if (await confirmed('Remove type ' + current.name + ' from this project?', { accept: 'Remove' })) void edit({ kind: 'remove', name: current.name });
            }}>Remove type</Button>
          </form>}
        </> : <form onSubmit={event => {
          event.preventDefault();
          void edit({ kind: 'import', source });
        }} className="space-y-2">
          <label className="block text-xs">Open local headers, with the ones they include{' '}
            <input type="file" multiple accept=".h,.hh,.hpp,.c,.txt,text/plain" disabled={busy} onChange={event => {
              const picked = [...event.target.files ?? []];
              event.target.value = '';
              if (picked.length) void openHeaders(picked);
            }} />
          </label>
          {headers.length > 0 && <p className="break-words text-xs">Opened {headers.map(({ name }) => name).join(', ')}{' '}
            <button type="button" className="underline" disabled={busy} onClick={() => {
              setHeaders([]);
              setLeftOut([]);
              setSource('');
              setError('');
            }}>Start over</button>
          </p>}
          {leftOut.length > 0 && <p className="break-words text-xs text-muted-foreground">
            Without {leftOut.join(', ')}. Rizin has the usual types of system headers itself.
          </p>}
          <label className="block text-xs">C declarations
            <textarea required rows={12} maxLength={headerByteLimit} disabled={busy}
              className="mt-1 w-full rounded border bg-background p-2 font-mono"
              value={source} onChange={event => setSource(event.target.value)} />
          </label>
          <Button type="submit" disabled={busy || !source.trim() || !rizin.hasHeaderImport}>
            {busy ? 'Importing…' : 'Import declarations'}
          </Button>
          {!rizin.hasHeaderImport && <p className="text-xs">Install a runtime with checked C header import to use this action.</p>}
        </form>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
