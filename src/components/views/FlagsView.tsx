import { useCallback, useEffect, useRef, useState } from 'react';
import { Pencil, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Input } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { RizinInstance } from '@/lib/rizin';
import type { ReportState } from '@/lib/rizin/rizinProtocol';
import type { Column } from '@/lib/rizin/tableData';
import { flagName, type FlagRecord, type FlagEdit, type FlagPage, type FlagSpace } from '../../../mcp/src/flags';
import { address64 } from '../../../mcp/src/location';
import { NativeTable } from './NativeTable';

interface FlagsViewProps {
  rizin: RizinInstance;
  revision: number;
  filter: string;
  onSeek?: (address: string) => void;
  onBeside?: (address: string) => void;
  className?: string;
}

const columns: Column<FlagRecord>[] = [
  { title: 'Name', value: row => row.name },
  { title: 'Address', kind: 'address', value: row => row.offset },
  { title: 'Size', kind: 'number', value: row => row.size },
  { title: 'Alias', value: row => row.alias },
  { title: 'Original name', value: row => row.realname },
  { title: 'Comment', value: row => row.comment },
];

const initial: FlagPage = { space: '*', spaces: [], flags: [] };
const pending: ReportState = { status: 'loading', message: 'Loading flags…' };
type Mode = 'add' | 'alias' | 'new-space' | 'rename-space' | 'rename';

function FlagForm({ flag, spaces, busy, save, cancel }: {
  flag: FlagRecord;
  spaces: FlagSpace[];
  busy: boolean;
  save: (edit: FlagEdit) => void;
  cancel: () => void;
}) {
  const address = address64(flag.offset) ?? '';
  const submit = (data: FormData) => {
    const changed = (field: string, before: string) => {
      const value = data.get(field);
      return value == null || value === before ? undefined : String(value);
    };
    const size = changed('size', String(flag.size));
    save({
      kind: 'change', name: flag.name, address: changed('address', address), size: size === undefined ? size : Number(size),
      realname: changed('realname', flag.realname ?? ''), comment: changed('comment', flag.comment ?? ''), space: changed('space', ''),
    });
  };
  return (
    <form aria-label={'Edit flag ' + flag.name} className="border-b bg-muted/20 px-3 py-2 text-xs"
      onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}>
      <fieldset className="flex flex-wrap items-center gap-2" disabled={busy}>
        <strong>{flag.name}</strong>
        {!flag.alias && <label className="flex items-center gap-1">Address
          <Input name="address" className="h-8 w-48 text-xs" required defaultValue={address} />
        </label>}
        <label className="flex items-center gap-1">Size
          <Input name="size" type="number" className="h-8 w-20 text-xs" required min={Math.min(1, Number(flag.size))} max={4294967295}
            defaultValue={flag.size} />
        </label>
        <label className="flex items-center gap-1">Original name
          <Input name="realname" className="h-8 w-40 text-xs" maxLength={1024} defaultValue={flag.realname} />
        </label>
        <label className="flex min-w-48 flex-1 items-center gap-1">Comment
          <textarea name="comment" rows={1} className="w-full rounded-md border border-input bg-transparent px-3 py-1.5"
            defaultValue={flag.comment} />
        </label>
        <label className="flex items-center gap-1">Space
          <select name="space" className="h-8 max-w-52 rounded border bg-background px-2">
            <option value="">Keep</option>
            {spaces.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <Button size="sm" type="submit">Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
      </fieldset>
    </form>
  );
}

export function FlagsView({ rizin, revision, filter: asked, onSeek, onBeside, className }: FlagsViewProps) {
  const [page, setPage] = useState(initial);
  const [filter, setFilter] = useState(asked);
  const [state, setState] = useState<ReportState>(pending);
  const [mode, setMode] = useState<Mode>('add');
  const [original, setOriginal] = useState('');
  const [edited, setEdited] = useState<FlagRecord | null>(null);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [size, setSize] = useState('1');
  const [alias, setAlias] = useState('');
  const request = useRef<symbol | null>(null);
  const shown = useRef(initial.space);
  const busy = state.status === 'loading';
  const selected = page.spaces.find(item => item.name === page.space);

  function reset(next: Mode = 'add') {
    setEdited(null);
    setMode(next);
    setOriginal('');
    setName('');
    setAddress('');
    setAlias('');
    setSize('1');
  }

  const refresh = useCallback(async (space: string, change?: FlagEdit, quiet = false) => {
    const id = Symbol();
    request.current = id;
    if (!quiet) setState(change ? { status: 'loading', message: 'Saving flag change…' } : pending);
    try {
      const result = await rizin.flags(space, change);
      if (id !== request.current) return;
      if (result.space !== shown.current) setFilter('');
      shown.current = result.space;
      setPage(result);
      setState({ status: 'ready', command: 'flj' });
      if (!quiet) reset();
      if (change) toast.success('Flags updated');
    } catch (error) {
      if (id !== request.current) return;
      const message = error instanceof Error ? error.message : 'Could not read the selected flag space.';
      setState({ status: 'stale', message });
    } finally {
      if (id === request.current) request.current = null;
    }
  }, [rizin]);

  useEffect(() => {
    setPage(initial);
    void refresh('*');
    return () => { request.current = null; };
  }, [refresh]);

  // after a change elsewhere, leave the form alone. a request that is still open already sees the change,
  // and its answer can be here before this render knows the space it shows.
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    if (!request.current) void refresh(shown.current, undefined, true);
  }, [revision, refresh]);

  function submit() {
    let edit: FlagEdit;
    if (mode === 'add') edit = { kind: 'add', name, address, size: Number(size) };
    else if (mode === 'alias') edit = { kind: 'alias', name, expression: alias };
    else if (mode === 'rename') edit = { kind: 'rename', name: original, next: name };
    else edit = { kind: mode, name };
    void refresh(page.space, edit);
  }

  return (
    <div className={cn('flex h-full min-h-0 flex-col', className)}>
      {edited ? <FlagForm key={edited.name} flag={edited} spaces={page.spaces} busy={busy} cancel={() => reset()}
        save={edit => void refresh(page.space, edit)} />
      : <form className="border-b bg-muted/20 px-3 py-2 text-xs" onSubmit={event => { event.preventDefault(); submit(); }}>
        <fieldset className="flex flex-wrap items-center gap-2" disabled={busy}>
          <select aria-label="Flag operation" className="h-8 rounded border bg-background px-2"
            value={mode} onChange={event => reset(event.target.value as Mode)}>
            <option value="add">Add flag</option>
            <option value="alias">Add alias</option>
            <option value="new-space">New space</option>
            {selected && <option value="rename-space">Rename space</option>}
            {mode === 'rename' && <option value="rename">Rename {original}</option>}
          </select>
          <Input aria-label="Flag or space name" required maxLength={255} placeholder="Name"
            className="h-8 min-w-28 flex-1 text-xs" value={name} onChange={event => setName(event.target.value)} />
          {mode === 'add' && <>
            <Input aria-label="Flag address" placeholder="0x address or decimal" className="h-8 w-48 text-xs"
              required value={address} onChange={event => setAddress(event.target.value)} />
            <label className="flex items-center gap-1">Size
              <Input type="number" className="h-8 w-20 text-xs" required min={1} max={4294967295}
                value={size} onChange={event => setSize(event.target.value)} />
            </label>
          </>}
          {mode === 'alias' && <Input aria-label="Alias expression" placeholder="flag+0x10" required
            value={alias} className="h-8 w-52 text-xs" onChange={event => setAlias(event.target.value)} />}
          <Button size="sm" type="submit">{mode.startsWith('rename') ? 'Rename' : 'Create'}</Button>
          {mode === 'rename' && <Button type="button" size="sm" variant="ghost" onClick={() => reset()}>Cancel</Button>}
        </fieldset>
      </form>}
      <NativeTable className="min-h-0 flex-1" title="Flags" key={page.space} columns={columns} rows={page.flags}
        source={async () => ({ project: await rizin.exportedProject() })} options={{ 'Flag space': page.space === '*' ? 'All spaces' : page.space }}
        state={state} filter={filter} copy={row => row.name} onNavigate={onSeek} onBeside={onBeside} tools={<>
          <select className="h-8 max-w-52 rounded border bg-background px-2" disabled={busy} aria-label="Flag space"
            value={page.space} onChange={event => void refresh(event.target.value)}>
            <option value="*">All spaces</option>
            {page.spaces.map(item => <option key={item.name} value={item.name}>{item.name} ({item.count})</option>)}
          </select>
          {selected?.count === 0 && <button disabled={busy} className="underline" onClick={() => {
            if (window.confirm('Remove empty space ' + page.space + '?')) void refresh(page.space, { kind: 'remove-space' });
          }}>Remove empty space</button>}
          <button aria-label="Refresh flags" disabled={busy} onClick={() => void refresh(page.space)}><RefreshCw size={14} /></button>
        </>} actions={row => flagName.test(row.name) && <>
          <button title="Rename" aria-label={'Rename flag ' + row.name} disabled={busy} onClick={() => {
            reset('rename');
            setOriginal(row.name);
            setName(row.name);
          }}><Pencil size={13} /></button>
          <button title="Edit" aria-label={'Edit flag ' + row.name} disabled={busy} onClick={() => {
            reset();
            setEdited(row);
          }}><SlidersHorizontal size={13} /></button>
          <button aria-label={'Remove flag ' + row.name} disabled={busy} onClick={() => {
            if (window.confirm('Remove flag ' + row.name + '?')) void refresh(page.space, { kind: 'remove', name: row.name });
          }}><Trash2 size={13} /></button>
        </>} />
    </div>
  );
}
