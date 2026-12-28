import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { asTyped } from '@/lib/asTyped';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { reasonOf } from '@/lib/reasons';
import { useKept } from '@/hooks';
import { Button, Input, Select } from '@/components/ui';
import { DataTable, type DataColumn } from '@/components/ui/DataTable';
import { HiddenNote } from '@/components/ui/HiddenNote';
import type { RizinInstance } from '@/lib/rizin';
import type { ReportState } from '@/lib/rizin/rizinProtocol';
import { flagName, type FlagRecord, type FlagEdit, type FlagPage, type FlagSpace } from '../../../mcp/src/flags';
import { address64 } from '../../../mcp/src/location';
import { nameTone } from './functionRows';

interface FlagsViewProps {
  rizin: RizinInstance;
  revision: number;
  filter: string;
  onSeek?: (address: string) => void;
  onBeside?: (address: string) => void;
  className?: string;
}

const columns: DataColumn<FlagRecord>[] = [
  { title: 'Address', kind: 'address', value: row => row.offset },
  { title: 'Name', main: true, tone: row => nameTone(row.name), value: row => row.name },
  { title: 'Size', kind: 'number', value: row => row.size },
  { title: 'Alias', value: row => row.alias },
  { title: 'Original name', value: row => row.realname },
  { title: 'Comment', value: row => row.comment },
];

const initial: FlagPage = { space: '*', spaces: [], flags: [] };
const pending: ReportState = { status: 'loading', message: 'Loading flags…' };
type Mode = 'add' | 'alias' | 'new-space' | 'rename-space' | 'rename';

const Refused = ({ children }: { children: string }) => children && <p role="alert" className="mt-1 text-xs text-danger [overflow-wrap:anywhere]">{children}</p>;

function FlagForm({ flag, spaces, busy, problem, save, cancel }: {
  flag: FlagRecord;
  spaces: FlagSpace[];
  busy: boolean;
  problem: string;
  save: (edit: FlagEdit) => void;
  cancel: () => void;
}) {
  const address = address64(flag.offset) ?? '';
  const [typed, setTyped] = useState(`${flag.realname ?? ''} ${flag.comment ?? ''}`);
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
    <form aria-label={'Edit flag ' + flag.name} onSubmit={event => { event.preventDefault(); submit(new FormData(event.currentTarget)); }}
      onInput={event => { const data = new FormData(event.currentTarget); setTyped(`${data.get('realname')} ${data.get('comment')}`); }}>
      <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1.5" disabled={busy}>
        <strong className="break-all font-mono text-xs">{flag.name}</strong>
        {!flag.alias && <label className="flex items-center gap-1.5">Address
          <Input name="address" {...asTyped} className="sm w-40 font-mono text-xs" required defaultValue={address} />
        </label>}
        <label className="flex items-center gap-1.5">Size
          <Input name="size" type="number" className="sm w-20" required min={Math.min(1, Number(flag.size))} max={4294967295} defaultValue={flag.size} />
        </label>
        <label className="flex items-center gap-1.5">Original name
          <Input name="realname" {...asTyped} className="sm w-40 font-mono text-xs" maxLength={1024} defaultValue={flag.realname} />
        </label>
        <label className="flex min-w-48 flex-1 items-center gap-1.5">Comment
          <textarea name="comment" rows={1} className="field min-w-0 flex-1 !py-[3px]" defaultValue={flag.comment} />
        </label>
        <label className="flex items-center gap-1.5">Space
          <Select name="space" className="sm max-w-52">
            <option value="">Keep</option>
            {spaces.map(({ name }) => <option key={name} value={name}>{name}</option>)}
          </Select>
        </label>
        <Button size="sm" type="submit">Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={cancel}>Cancel</Button>
      </fieldset>
      <HiddenNote text={typed} />
      <Refused>{problem}</Refused>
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
  const [keptSpace, keepSpace] = useKept(asked ? null : 'Flag space', initial.space);
  const shown = useRef(keptSpace);
  const busy = state.status === 'loading';
  const selected = page.spaces.find(item => item.name === page.space);

  const [problem, setProblem] = useState('');
  function reset(next: Mode = 'add') {
    setProblem('');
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
    if (!quiet) setProblem('');
    if (!quiet) setState(change ? { status: 'loading', message: 'Saving flag change…' } : pending);
    try {
      const result = await rizin.flags(space, change).catch(error => {
        // the terminal can rename or remove the space.
        if (change || space === initial.space || id !== request.current) throw error;
        toast.error('Flag space ' + space + ' not read', { description: reasonOf(error) + ' All spaces are shown.' });
        return rizin.flags(initial.space);
      });
      if (id !== request.current) return;
      if (result.space !== shown.current) setFilter('');
      shown.current = result.space;
      keepSpace(result.space);
      setPage(result);
      setState({ status: 'ready', command: 'flj' });
      if (!quiet) reset();
      if (change) toast.success('Flags updated');
    } catch (error) {
      if (id !== request.current) return;
      const message = reasonOf(error);
      setProblem(change ? message : '');
      setState(change ? { status: 'ready', command: 'flj' } : { status: 'unavailable', message });
    } finally {
      if (id === request.current) request.current = null;
    }
  }, [rizin, keepSpace]);

  useEffect(() => {
    setPage(initial);
    void refresh(shown.current);
    return () => { request.current = null; };
  }, [refresh]);

  // leave the form alone after outside changes. an open request already sees the change,
  // and its answer can arrive before this render knows the space it shows.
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

  const form = edited ? (
    <FlagForm key={edited.name} flag={edited} spaces={page.spaces} busy={busy} problem={problem} cancel={() => reset()} save={edit => void refresh(page.space, edit)} />
  ) : (
    <form onSubmit={event => { event.preventDefault(); submit(); }}>
      <fieldset className="flex flex-wrap items-center gap-x-2 gap-y-1.5" disabled={busy}>
        <Select aria-label="Flag operation" className="sm" value={mode} onChange={event => reset(event.target.value as Mode)}>
          <option value="add">Add flag</option>
          <option value="alias">Add alias</option>
          <option value="new-space">New space</option>
          {selected && <option value="rename-space">Rename space</option>}
          {mode === 'rename' && <option value="rename">Rename {original}</option>}
        </Select>
        <Input aria-label="Flag or space name" required maxLength={255} placeholder="Name" className="sm min-w-24 max-w-xs flex-1 font-mono text-xs" value={name}
          {...asTyped} onChange={event => setName(event.target.value)} />
        {mode === 'add' && <>
          <Input aria-label="Flag address" placeholder="0x address or decimal" className="sm w-44 font-mono text-xs" required value={address}
            {...asTyped} onChange={event => setAddress(event.target.value)} />
          <label className="flex items-center gap-1.5">Size
            <Input type="number" className="sm w-16" required min={1} max={4294967295} value={size} onChange={event => setSize(event.target.value)} />
          </label>
        </>}
        {mode === 'alias' && <Input aria-label="Alias expression" placeholder="flag+0x10" required value={alias} className="sm w-52 font-mono text-xs"
          {...asTyped} onChange={event => setAlias(event.target.value)} />}
        <Button size="sm" type="submit" variant="outline">{mode.startsWith('rename') ? 'Rename' : 'Create'}</Button>
        {mode === 'rename' && <Button type="button" size="sm" variant="ghost" onClick={() => reset()}>Cancel</Button>}
      </fieldset>
      <Refused>{problem}</Refused>
    </form>
  );

  return (
    <DataTable className={className} title="Flags" noun={['flag', 'flags']} key={page.space} columns={columns} rows={page.flags}
      source={async () => ({ project: await rizin.exportedProject() })} options={{ 'Flag space': page.space === '*' ? 'All spaces' : page.space }}
      state={state} onReload={state.status === 'unavailable' ? () => refresh(page.space, undefined, true) : undefined} filter={filter} onNavigate={onSeek} onBeside={onBeside} form={form} tools={<>
        <Select className="sm max-w-52" disabled={busy} aria-label="Flag space" value={page.space} onChange={event => void refresh(event.target.value)}>
          <option value="*">All spaces</option>
          {page.spaces.map(item => <option key={item.name} value={item.name}>{item.name} ({item.count})</option>)}
        </Select>
        {selected?.count === 0 && <Button variant="outline" size="sm" disabled={busy} onClick={async () => {
          if (await confirmed('Remove empty space ' + page.space + '?', { accept: 'Remove' })) void refresh(page.space, { kind: 'remove-space' });
        }}>Remove empty space</Button>}
        <Button variant="ghost" size="icon-sm" aria-label="Refresh flags" title="Refresh flags" disabled={busy} onClick={() => void refresh(page.space)}>
          <RefreshCw size={14} strokeWidth={1.5} aria-hidden="true" />
        </Button>
      </>} menu={(row, showForm) => {
        if (!flagName.test(row.name)) return [];
        const blocked = busy ? 'The flags are being read.' : undefined;
        return [
          { label: 'Rename flag ' + row.name, brief: 'Rename', blocked, run: () => {
            reset('rename');
            setOriginal(row.name);
            setName(row.name);
            showForm();
          } },
          { label: 'Edit flag ' + row.name, brief: 'Edit', blocked, run: () => {
            reset();
            setEdited(row);
            showForm();
          } },
          { label: 'Remove flag ' + row.name, blocked, danger: true, run: () => void confirmed('Remove flag ' + row.name + '?', { accept: 'Remove', text: 'Only the name is removed. What is at its address stays.' }).then(yes => {
            if (yes) void refresh(page.space, { kind: 'remove', name: row.name });
          }) },
        ];
      }} />
  );
}
