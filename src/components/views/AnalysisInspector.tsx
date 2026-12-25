import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import type { FunctionEdit, InstructionEdit } from '../../../mcp/src/analysisInspection';
import { byteCount } from '../../../mcp/src/changeLog';
import type { TextEncoding } from '../../../mcp/src/dataMarks';
import { numberBases, operandText, type NumberBase } from '../../../mcp/src/operandHints';
import { withDelta } from '../../../mcp/src/passes';
import type { Address } from '@/lib/rizin/analysisModel';
import { formatAddressShort, stripAnsi } from '@/lib/utils/format';
import type { RizinInstance } from '@/lib/rizin';
import { splitTypes, type TypeRow } from '@/lib/rizin/navigation';
import { readTable } from '@/lib/rizin/records';
import { Button, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input } from '@/components/ui';
import { downloadBytes } from '@/lib/utils/download';
import { CodeEvaluation } from './CodeEvaluation';
import { TypeWorkspace, type TypeSelection } from './TypeWorkspace';

type FunctionInfo = Awaited<ReturnType<RizinInstance['describeFunction']>>;
type InstructionInfo = Awaited<ReturnType<RizinInstance['describeInstruction']>>;
type Action = FunctionEdit['kind'];

const actions: { id: Action; name: string }[] = [
  { id: 'rename-variable', name: 'Rename variable' },
  { id: 'variable-type', name: 'Change variable type' },
  { id: 'prototype', name: 'Set prototype' },
  { id: 'convention', name: 'Set calling convention' },
  { id: 'resize', name: 'Change function end' },
  { id: 'reanalyze', name: 'Analyze again' },
  { id: 'add-block', name: 'Add block' },
  { id: 'no-return', name: 'Mark as never returning' },
  { id: 'recover-variables', name: 'Recover variables' },
  { id: 'remove', name: 'Remove function analysis' },
];

const baseLabels: Record<NumberBase, string> = {
  binary: 'Binary', octal: 'Octal', decimal: 'Signed decimal', unsigned: 'Unsigned decimal', hexadecimal: 'Hexadecimal',
  text: 'Text', port: 'Network port', 'ip-address': 'IP address', syscall: 'System call',
};

const labels: { [kind in Action]?: string } = {
  create: 'Function name', prototype: 'Name in prototype', convention: 'Calling convention', resize: 'Exclusive end address',
  'add-block': 'Block address', 'rename-variable': 'New variable name', 'variable-type': 'New variable type',
};

const notes: { [kind in Action | 'returns']?: string } = {
  'variable-type': 'A C type such as char [16], struct tm * or int (*)(char *, int).',
  reanalyze: 'Finds the code of this function again. Its name, signature, variables and comments stay.',
  'no-return': 'The code after a call to this function no longer belongs to its callers.',
  returns: 'The code after a call to this function belongs to its callers again.',
  'recover-variables': 'Finds the variables again and keeps existing names and types. Not possible when they come from debug information.',
};

interface Props {
  instance: RizinInstance;
  address: Address;
  open: boolean;
  close: () => void;
  revision: number;
  // the tab that is open first.
  part?: 'instruction' | 'overrides';
}

// a declaration with links to its types.
function Declaration({ text, types, open }: { text: string; types: TypeRow[]; open: (name: string) => void }) {
  const parts = useMemo(() => splitTypes(text, types), [text, types]);
  return parts.map((part, i) => i % 2 === 0 ? part
    : <button key={i} type="button" className="text-left text-primary hover:underline" title={'Open ' + part} onClick={() => open(part)}>{part}</button>);
}

function Effects({ effects }: Pick<NonNullable<InstructionInfo>, 'effects'>) {
  if (!('reads' in effects)) return <p>Registers and memory: {effects.missing}</p>;
  const { reads, writes, conditional, memory, stack, missing } = effects;
  const rows = [
    ['Registers read', reads.join(', ')],
    ['Registers changed', writes.map(name => name + (conditional.includes(name) ? ' (under a condition)' : '')).join(', ')],
    ['Memory', memory.map(kind => kind === 'read' ? 'read' : 'written').join(', ')],
    ['Stack pointer', stack === null ? missing ? 'unknown' : 'depends on a value' : stack ? (stack > 0 ? '+' : '') + byteCount(stack) : 'unchanged'],
  ];
  return <div className="space-y-1">
    <table aria-label="Effects" className="w-full text-left text-xs">
      <tbody>{rows.map(([title, value]) => <tr key={title} className="border-t first:border-0">
        <th scope="row" className="w-40 py-1 font-normal text-muted-foreground">{title}</th><td className="break-words font-mono">{value || 'none'}</td>
      </tr>)}</tbody>
    </table>
    {missing && <p className="text-xs text-muted-foreground">{missing}</p>}
  </div>;
}

export function AnalysisInspector({ instance, address, open, close, revision, part = 'instruction' }: Props) {
  const [tab, setTab] = useState<'instruction' | 'function' | 'overrides' | 'evaluate'>(part);
  const [instruction, setInstruction] = useState<InstructionInfo>();
  const [fn, setFunction] = useState<FunctionInfo>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<Action | ''>('');
  const [variable, setVariable] = useState('');
  const [value, setValue] = useState('');
  const [returns, setReturns] = useState('');
  const [parameters, setParameters] = useState<Array<{ name: string; type: string }>>([]);
  const [variadic, setVariadic] = useState(false);
  const [block, setBlock] = useState({ size: '', jump: '', fail: '' });
  const [types, setTypes] = useState<TypeRow[]>([]);
  const [type, setType] = useState<TypeSelection>();
  const openType = (name: string) => setType({ category: 'type', name });

  useEffect(() => {
    if (!open) return;
    let current = true;
    setError('');
    setAction('');
    setValue('');
    setVariable('');
    setInstruction(undefined);
    setFunction(undefined);
    const fail = (error: unknown) => {
      if (current) setError(error instanceof Error ? error.message : String(error));
    };
    if (tab === 'instruction') void instance.describeInstruction(address).then(
      info => { if (current) setInstruction(info); }, fail);
    if (tab === 'function') {
      void instance.describeFunction(address).then(info => { if (current) setFunction(info); }, fail);
      void instance.executeCommandDetailed('tj').then(report => {
        const rows = readTable('tj', report, instance.currentFile?.target) as TypeRow[];
        if (current) setTypes(rows);
      }).catch(error => { if (current) toast.error('The types here have no links. ' + (error instanceof Error ? error.message : String(error))); });
    }
    return () => { current = false; };
  }, [instance, address, tab, open, revision]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!action) return;
    let edit: FunctionEdit;
    switch (action) {
      case 'rename-variable':
        edit = { kind: action, name: variable, next: value.trim() };
        break;
      case 'variable-type':
        edit = { kind: action, name: variable, type: value.trim() };
        break;
      case 'prototype':
        edit = { kind: action, returns: returns.trim(), variadic,
          parameters: parameters.map(arg => ({ name: arg.name.trim(), type: arg.type.trim() })),
          ...(value.trim() !== fn?.record.name && { name: value.trim() }) };
        break;
      case 'resize':
        edit = { kind: action, end: value.trim() };
        break;
      case 'recover-variables':
      case 'reanalyze':
        edit = { kind: action };
        break;
      case 'add-block':
        edit = { kind: action, address: value.trim(), size: Number(block.size),
          ...(block.jump.trim() && { jump: block.jump.trim() }), ...(block.fail.trim() && { fail: block.fail.trim() }) };
        break;
      case 'no-return':
        edit = { kind: action, value: !fn?.record.noreturn };
        break;
      case 'remove':
        if (!await confirmed('Remove the analysis for ' + fn?.record.name + '?', { accept: 'Remove', danger: true, text: 'You can restore an older revision.' })) return;
        edit = { kind: 'remove' };
        break;
      case 'create':
      case 'convention':
        edit = { kind: action, name: value.trim() };
        break;
      default:
        return;
    }
    void apply(edit);
  }

  async function apply(edit: FunctionEdit) {
    try {
      setBusy(true);
      const { changed, delta } = await instance.editFunction(fn?.address ?? address, edit);
      toast.success(changed ? withDelta('Function updated', delta) : 'No change');
      setAction('');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Function edit failed.');
    } finally {
      setBusy(false);
    }
  }

  const label = action && labels[action];
  const note = action && notes[action === 'no-return' && fn?.record.noreturn ? 'returns' : action];
  const info = tab === 'instruction' ? instruction : fn;
  const op = instruction?.record;
  return (
    <Dialog open={open} onOpenChange={next => { if (!next && !busy) close(); }}>
      <DialogContent className="max-h-[85dvh] w-[96vw] max-w-3xl overflow-auto">
        <DialogHeader>
          <DialogTitle>Analysis at {formatAddressShort(address)}</DialogTitle>
          <DialogDescription>Inspect the instruction, its overrides or the containing function, or run the code from here on test values.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline"
            aria-pressed={tab === 'instruction'} disabled={busy} onClick={() => setTab('instruction')}>Instruction</Button>
          <Button size="sm" variant="outline"
            aria-pressed={tab === 'function'} disabled={busy} onClick={() => setTab('function')}>Function</Button>
          <Button size="sm" variant="outline"
            aria-pressed={tab === 'overrides'} disabled={busy} onClick={() => setTab('overrides')}>Decode overrides</Button>
          <Button size="sm" variant={tab === 'evaluate' ? 'secondary' : 'outline'}
            aria-pressed={tab === 'evaluate'} disabled={busy} onClick={() => setTab('evaluate')}>Evaluate</Button>
          {(tab === 'instruction' || tab === 'function') && info && <Button size="sm" variant="outline" onClick={() => downloadBytes(
            new TextEncoder().encode(JSON.stringify(info, null, 2)), tab + '-' + info.address + '.json')}>Export JSON</Button>}
        </div>
        {tab === 'overrides'
          ? <DecodeOverrides instance={instance} address={address} revision={revision} busy={busy} setBusy={setBusy} />
          : tab === 'evaluate' ? <CodeEvaluation instance={instance} address={address} revision={revision} />
          : error ? <p role="alert" className="text-sm text-destructive">{error}</p> : info === undefined
            ? <p role="status" className="text-sm">Reading Rizin analysis…</p>
            : info === null && <p className="text-sm">No {tab} record at this address.</p>}
        {tab === 'instruction' && op && <article className="space-y-3 text-sm">
          <div className="space-y-1 rounded border p-3 font-mono">
            <p>{stripAnsi(String(op.disasm ?? op.opcode ?? ''))}</p>
            <p className="break-all text-xs text-muted-foreground">{String(op.bytes)} · {byteCount(Number(op.size))} · {String(op.type)}</p>
          </div>
          {op.description != null && <p>{String(op.description)}</p>}
          <Effects effects={instruction.effects} />
          {[['Operands', op.opex], ['ESIL', op.esil], ['RzIL', op.rzil], ['Native instruction record', op]].map(([title, value]) =>
            <details key={String(title)} className="rounded border p-2" open={title === 'Operands'}>
              <summary className="cursor-pointer">{String(title)}</summary>
              {value ? <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">
                {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
              </pre> : <p className="text-xs text-muted-foreground">The decoder returned no data for this field.</p>}
            </details>)}
        </article>}
        {tab === 'function' && fn && <article className="space-y-3 text-sm">
          <div className="rounded border p-3">
            <div className="break-words font-mono"><Declaration text={fn.signature || fn.record.name} types={types} open={openType} /></div>
            <p className="mt-1 text-xs text-muted-foreground">{fn.address} · {byteCount(fn.record.size)} · {fn.record.calltype || 'Unknown calling convention'}</p>
          </div>
          {fn.variables.length > 0 && <table aria-label="Function variables" className="w-full text-left text-xs">
            <thead><tr><th scope="col">Name</th><th scope="col">Type</th><th scope="col">Kind</th><th scope="col">Storage</th></tr></thead>
            <tbody>{fn.variables.map(item => <tr key={item.name} className="border-t font-mono">
              <td className="py-1">{item.name}</td><td><Declaration text={item.type} types={types} open={openType} /></td><td>{item.arg ? 'Argument' : 'Local'}</td>
              <td>{String(item.storage?.reg ?? item.storage?.stack ?? '')}</td>
            </tr>)}</tbody>
          </table>}
          <details className="rounded border p-2">
            <summary className="cursor-pointer">Blocks ({fn.blocks.length})</summary>
            <ul aria-label="Function blocks" className="max-h-64 overflow-auto text-xs">{fn.blocks.map(item =>
              <li key={item.address} className="flex flex-wrap items-center gap-x-3 border-t py-1 first:border-0">
                <span className="font-mono">{formatAddressShort(item.address)}</span>
                <span>{byteCount(item.size)}</span>
                {item.jump && <span>jumps to <span className="font-mono">{formatAddressShort(item.jump)}</span></span>}
                {item.fail && <span>or continues at <span className="font-mono">{formatAddressShort(item.fail)}</span></span>}
                {instance.hasApplyProject && item.address !== fn.address && <Button size="sm" variant="outline" className="ml-auto" disabled={busy}
                  aria-label={'Remove the block at ' + formatAddressShort(item.address)}
                  onClick={() => void apply({ kind: 'remove-block', address: item.address })}>Remove</Button>}
              </li>)}</ul>
          </details>
          <details className="rounded border p-2">
            <summary className="cursor-pointer">Native function record</summary>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(fn.record, null, 2)}</pre>
          </details>
        </article>}
        {tab === 'function' && fn !== undefined && !error && instance.hasApplyProject &&
          <form className="space-y-2 rounded border p-3" onSubmit={submit}>
            <label className="block text-xs">Function edit{' '}
              <select className="rounded border bg-background px-1 py-1" value={action} disabled={busy}
                onChange={event => {
                  const change = event.target.value as Action;
                  setAction(change);
                  setVariable('');
                  setValue(change === 'prototype' ? fn!.record.name :
                    change === 'resize' && fn?.record.maxbound != null ? formatAddressShort(fn.record.maxbound) : '');
                  setParameters(fn?.prototype?.parameters ?? []);
                  setReturns(fn?.prototype?.returns ?? '');
                  setVariadic(fn?.prototype?.variadic ?? false);
                  setBlock({ size: '', jump: '', fail: '' });
                }}>
                <option value="">Choose an operation</option>
                {fn ? actions.map(item => <option key={item.id} value={item.id}
                  disabled={(item.id === 'rename-variable' || item.id === 'variable-type') && !fn.variables.length}>
                  {item.id === 'no-return' && fn.record.noreturn ? 'Mark as returning' : item.name}</option>)
                  : <option value="create">Analyze new function</option>}
              </select>
            </label>
            {(action === 'rename-variable' || action === 'variable-type') && <label className="block text-xs">Variable{' '}
              <select required className="rounded border bg-background p-1" value={variable} disabled={busy} onChange={event => {
                setVariable(event.target.value);
                if (action === 'variable-type') setValue(fn?.variables.find(item => item.name === event.target.value)?.type ?? '');
              }}>
                <option value="">Choose a variable</option>
                {fn?.variables.map(item => <option key={item.name}>{item.name}</option>)}
              </select>
            </label>}
            {label && <label className="block text-xs">{label}
              <Input className="h-8" value={value} onChange={event => setValue(event.target.value)} disabled={busy} required maxLength={action === 'variable-type' ? 512 : 255} />
            </label>}
            {action === 'add-block' && <>
              <label className="block text-xs">Block bytes
                <Input className="h-8" type="number" min={1} max={65536} value={block.size} disabled={busy} required
                  onChange={event => setBlock({ ...block, size: event.target.value })} />
              </label>
              <label className="block text-xs">Jump target (blank uses the last instruction)
                <Input className="h-8" value={block.jump} disabled={busy} maxLength={18}
                  onChange={event => setBlock({ ...block, jump: event.target.value })} />
              </label>
              <label className="block text-xs">Next block without the jump (blank uses the last instruction)
                <Input className="h-8" value={block.fail} disabled={busy} maxLength={18}
                  onChange={event => setBlock({ ...block, fail: event.target.value })} />
              </label>
            </>}
            {note && <p className="text-xs text-muted-foreground">{note}</p>}
            {action === 'prototype' && <>
              <label className="block text-xs">Return type
                <Input className="h-8" value={returns} onChange={event => setReturns(event.target.value)} disabled={busy} required maxLength={128} />
              </label>
              {parameters.map((param, index) => <div key={index} className="flex flex-wrap items-end gap-1">
                <label className="min-w-24 flex-1 text-xs">Argument {index + 1} name
                  <Input className="h-8" value={param.name} disabled={busy} required maxLength={120}
                    onChange={event => setParameters(items => items.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />
                </label>
                <label className="min-w-24 flex-1 text-xs">Argument {index + 1} type
                  <Input className="h-8" value={param.type} disabled={busy} required maxLength={512}
                    onChange={event => setParameters(items => items.map((item, i) => i === index ? { ...item, type: event.target.value } : item))} />
                </label>
                <Button size="sm" variant="outline" type="button" disabled={busy}
                  onClick={() => setParameters(items => items.filter((_, i) => i !== index))}>Remove argument {index + 1}</Button>
              </div>)}
              <Button type="button" size="sm" variant="outline" disabled={busy || parameters.length >= 16}
                onClick={() => setParameters(items => [...items, { name: '', type: '' }])}>Add argument</Button>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={variadic} disabled={busy} onChange={event => setVariadic(event.target.checked)} />
                Takes more arguments (...)
              </label>
            </>}
            {action && <Button size="sm" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Apply edit'}</Button>}
          </form>}
        {type && type !== 'import' && <TypeWorkspace key={type.name} rizin={instance} selection={type} address={address}
          close={() => setType(undefined)} onEdit={setType} />}
      </DialogContent>
    </Dialog>
  );
}

// the number that each operation takes.
const amounts: Partial<Record<InstructionEdit['kind'], string>> = {
  size: 'Instruction bytes (blank clears hint)',
  'mark-data': 'Data bytes',
  'mark-items': 'How many numbers',
  'mark-string': 'Text bytes (blank ends at the first zero)',
  'mark-format': 'Record bytes (blank takes the size of the format)',
  'clear-data': 'Bytes (blank clears the mark that starts here)',
};

function DecodeOverrides({ instance, address, revision, busy, setBusy }: Pick<Props, 'instance' | 'address' | 'revision'> & {
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [overrides, setOverrides] = useState<Awaited<ReturnType<RizinInstance['describeDecodeOverrides']>>>();
  const [action, setAction] = useState<InstructionEdit['kind']>('size');
  const [value, setValue] = useState('');
  const [branch, setBranch] = useState<'jump' | 'call'>('jump');
  const [place, setPlace] = useState(0);
  const [names, setNames] = useState<string[]>([]);
  const [itemSize, setItemSize] = useState<1 | 2 | 4 | 8>(4);
  const [encoding, setEncoding] = useState<TextEncoding>('utf8');
  const [format, setFormat] = useState('');
  const [error, setError] = useState('');
  const shown = action === 'number-base' || action === 'enum' || action === 'member';

  useEffect(() => {
    if (action !== 'enum' && action !== 'member') return;
    let current = true;
    const report = action === 'enum' ? 'tej' : 'tsj';
    void instance.executeCommandDetailed(report).then(answer => {
      if (current) setNames((readTable(report, answer) as { name: string }[]).map(({ name }) => name));
    }).catch(() => { if (current) setNames([]); });
    return () => { current = false; };
  }, [action, instance]);

  useEffect(() => {
    let current = true;
    setOverrides(undefined);
    setError('');
    void instance.describeDecodeOverrides(address).then(
      data => { if (current) setOverrides(data); },
      failure => { if (current) setError(failure instanceof Error ? failure.message : String(failure)); },
    );
    return () => { current = false; };
  }, [instance, address, revision]);

  // the form asks for the number where one is needed.
  function chosen(): InstructionEdit {
    const number = value === '' ? null : Number(value);
    const bytes = number ?? undefined;
    switch (action) {
      case 'bits': return { kind: action, bits: number as 16 | 32 | 64 | null };
      case 'size': return { kind: action, bytes: number };
      case 'target': return { kind: action, target: value.trim() ? { type: branch, address: value.trim() } : null };
      case 'number-base': return { kind: action, base: (value || null) as NumberBase | null, number: place };
      case 'enum': case 'member': return { kind: action, name: value.trim() || null, number: place };
      case 'mark-data': return { kind: action, bytes: number! };
      case 'mark-items': return { kind: action, size: itemSize, count: number! };
      case 'mark-string': return { kind: action, encoding, bytes: wide ? undefined : bytes };
      case 'mark-format': return { kind: action, format: format.trim(), bytes };
      case 'clear-data': return { kind: action, bytes };
    }
  }

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await instance.editInstruction(address, chosen());
      setOverrides(result.overrides);
      toast.success(result.changed ? withDelta('Analysis override saved', result.delta) : 'No change');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  }

  const hint = overrides?.hint;
  // utf-16 and utf-32 text always ends at its first zero.
  const wide = action === 'mark-string' && (encoding === 'utf16' || encoding === 'utf32');
  const amount = wide ? undefined : amounts[action];
  return (
    <section className="space-y-3 text-sm">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {overrides ? <>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded border p-3">
          <dt>Shown as</dt><dd className="break-words font-mono">{overrides.instruction}</dd>
          <dt>Instruction size hint</dt><dd>{String(hint?.size ?? 'Automatic')}</dd>
          <dt>Decoder bits hint</dt><dd>{String(hint?.bits ?? 'Automatic')}</dd>
          <dt>Branch target</dt><dd>{hint?.jump == null ? 'Automatic'
            : (hint.type === 'call' ? 'Calls ' : 'Jumps to ') + formatAddressShort(hint.jump as Address)}</dd>
          <dt>Number or offset</dt><dd className="break-words">{operandText(hint).replace(/^./, first => first.toUpperCase()) || 'Automatic'}</dd>
          <dt>Marks</dt><dd className="break-words">{overrides.data.length ? overrides.data.map(mark =>
            formatAddressShort(mark.offset) + ' · ' + { Cd: 'data', Cs: 'text "' + mark.name + '"', Cf: 'record ' + mark.name }[mark.type]
              + ' · ' + byteCount(mark.size)).join(', ') : 'None'}</dd>
        </dl>
        {instance.hasApplyProject && <form className="space-y-2 rounded border p-3" onSubmit={apply}>
          <label className="block text-xs">Operation
            <select value={action} disabled={busy} className="ml-2 rounded border bg-background p-1"
              onChange={event => { setAction(event.target.value as InstructionEdit['kind']); setValue(''); setPlace(0); }}>
              <option value="size">Set or clear instruction size</option>
              <option value="bits">Set or clear decoder bits</option>
              <option value="target">Set or clear branch target</option>
              <option value="number-base">Show a number in another base</option>
              <option value="enum">Show a number as an enum value</option>
              <option value="member">Show an offset as a structure member</option>
              <option value="mark-data">Mark range as data</option>
              <option value="mark-items">Mark a table of numbers</option>
              <option value="mark-string">Mark text</option>
              <option value="mark-format">Mark a formatted record</option>
              <option value="clear-data">Clear marks</option>
            </select>
          </label>
          {action === 'bits' ? <label className="block text-xs">Bits
            <select value={value} disabled={busy} className="ml-2 rounded border bg-background p-1"
              onChange={event => setValue(event.target.value)}>
              <option value="">Clear hint</option>
              <option value="16">16</option><option value="32">32</option><option value="64">64</option>
            </select>
            <span className="block pt-1 text-muted-foreground">Applies from this address through the next bits hint.</span>
          </label> : action === 'target' ? <>
            <label className="block text-xs">Instruction
              <select value={branch} disabled={busy} className="ml-2 rounded border bg-background p-1"
                onChange={event => setBranch(event.target.value as typeof branch)}>
                <option value="jump">Jumps to the target</option>
                <option value="call">Calls the target</option>
              </select>
            </label>
            <label className="block text-xs">Target address (blank clears it)
              <Input className="h-8" value={value} disabled={busy} maxLength={18} onChange={event => setValue(event.target.value)} />
              <span className="block pt-1 text-muted-foreground">The function around this instruction is analyzed again.</span>
            </label>
          </> : shown ? <>
            {action === 'number-base' ? <label className="block text-xs">Base
              <select value={value} disabled={busy} className="ml-2 rounded border bg-background p-1"
                onChange={event => setValue(event.target.value)}>
                <option value="">Clear hint</option>
                {numberBases.map(base => <option key={base} value={base}>{baseLabels[base]}</option>)}
              </select>
            </label> : <label className="block text-xs">
              {action === 'enum' ? 'Enum (blank clears it)' : 'Structure or member (blank clears it)'}
              <Input className="h-8 font-mono" list="operand-names" value={value} disabled={busy} maxLength={128}
                placeholder={action === 'member' ? 'point or point.y' : undefined} onChange={event => setValue(event.target.value)} />
              <datalist id="operand-names">{names.map(name => <option key={name} value={name} />)}</datalist>
              {action === 'member' && <span className="block pt-1 text-muted-foreground">With only the name of a structure, Rizin shows its member at the offset.</span>}
            </label>}
            <label className="block text-xs">Applies to the
              <select value={place} disabled={busy} className="mx-2 rounded border bg-background p-1"
                onChange={event => setPlace(Number(event.target.value))}>
                <option value={0}>first</option><option value={1}>second</option><option value={2}>third</option>
              </select>
              number of the instruction
            </label>
          </> : <>
            {action === 'mark-items' && <label className="block text-xs">Bytes of a number
              <select value={itemSize} disabled={busy} className="ml-2 rounded border bg-background p-1"
                onChange={event => setItemSize(Number(event.target.value) as typeof itemSize)}>
                <option>1</option><option>2</option><option>4</option><option>8</option>
              </select>
            </label>}
            {action === 'mark-string' && <label className="block text-xs">Encoding
              <select value={encoding} disabled={busy} className="ml-2 rounded border bg-background p-1"
                onChange={event => setEncoding(event.target.value as TextEncoding)}>
                <option value="utf8">UTF-8</option><option value="8bit">ASCII or other 8-bit</option>
                <option value="utf16">UTF-16</option><option value="utf32">UTF-32</option>
              </select>
            </label>}
            {action === 'mark-format' && <label className="block text-xs">Format, such as x4d2 id count
              <Input className="h-8 font-mono" value={format} disabled={busy} required maxLength={512} onChange={event => setFormat(event.target.value)} />
            </label>}
            {amount && <label className="block text-xs">{amount}
              <Input type="number" min={1} max={action === 'size' ? 32 : action === 'mark-items' ? 4096 : 65536} required={action === 'mark-data' || action === 'mark-items'}
                value={value} disabled={busy} onChange={event => setValue(event.target.value)} />
            </label>}
          </>}
          <Button size="sm" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Apply override'}</Button>
        </form>}
      </> : !error && <p role="status">Reading decode overrides…</p>}
    </section>
  );
}
