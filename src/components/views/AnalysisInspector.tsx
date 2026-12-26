import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { variablePlace } from '../../../mcp/src/annotationComparison';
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
import { asTyped } from '@/lib/asTyped';
import { reasonOf } from '@/lib/reasons';
import { cn } from '@/lib/utils';
import { Button, Check, Dialog, DialogPanel, Field, Input, Select } from '@/components/ui';
import { downloadBytes } from '@/lib/utils/download';
import { effectWords } from '@/components/shell/facts';
import { CodeEvaluation } from './CodeEvaluation';
import { TypeWorkspace, type TypeSelection } from './TypeWorkspace';

type FunctionInfo = Awaited<ReturnType<RizinInstance['describeFunction']>>;
type InstructionInfo = Awaited<ReturnType<RizinInstance['describeInstruction']>>;
type Action = FunctionEdit['kind'];
const parts = { instruction: 'Instruction', function: 'Function', overrides: 'Decode overrides', evaluate: 'Evaluate' };
export type InspectorPart = keyof typeof parts;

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
  close: () => void;
  revision: number;
  // the tab that is open first.
  part?: InspectorPart;
}

// a declaration with links to its types.
function Declaration({ text, types, open }: { text: string; types: TypeRow[]; open: (name: string) => void }) {
  const parts = useMemo(() => splitTypes(text, types), [text, types]);
  return parts.map((part, i) => i % 2 === 0 ? part
    : <button key={i} type="button" className="text-left text-func hover:underline" title={'Open ' + part} onClick={() => open(part)}>{part}</button>);
}

function Effects({ effects }: Pick<NonNullable<InstructionInfo>, 'effects'>) {
  if (!('reads' in effects)) return <p>Registers and memory: {effects.missing}</p>;
  const { reads, changes, memory, stack } = effectWords(effects);
  const rows = [['Registers read', reads], ['Registers changed', changes], ['Memory', memory], ['Stack pointer', stack]];
  return <div className="space-y-1">
    <table aria-label="Effects" className="w-full text-left">
      <tbody>{rows.map(([title, value]) => <tr key={title}>
        <th scope="row" className="w-40 py-0.5 pr-3 align-top font-normal text-ink-2">{title}</th><td className="py-0.5 font-mono text-xs leading-5 [overflow-wrap:anywhere]">{value || 'none'}</td>
      </tr>)}</tbody>
    </table>
    {effects.missing && <p className="text-xs text-ink-2">{effects.missing}</p>}
  </div>;
}

const code = 'whitespace-pre-wrap font-mono text-xs leading-5 [overflow-wrap:anywhere]';
const head = 'pb-1 pr-3 font-normal text-ink-2';
const cell = 'py-0.5 pr-3 align-top [overflow-wrap:anywhere]';
const form = 'grid items-start gap-3 border-t border-rule pt-3 sm:grid-cols-2';
const all = 'sm:col-span-2';

const Facts = ({ of }: { of: string[] }) => <p className="flex flex-wrap gap-x-4 text-xs text-ink-2">{of.map((text, i) => <span key={i} className="min-w-0">{text}</span>)}</p>;

// a control that was off while an edit ran has lost the focus.
function useFocusAfter(busy: boolean, to: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    if (!busy && document.activeElement === document.body) to.current?.focus({ preventScroll: true });
  }, [busy, to]);
}

// a part of the record that opens.
function Part({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="border-t border-rule pt-2" open={open}>
      <summary className="cursor-pointer py-1 pointer-coarse:py-3">{title}</summary>
      <div tabIndex={0} role="region" aria-label={title} className="scroll-edges mt-1 max-h-64 overflow-auto low:max-h-none">{children}</div>
    </details>
  );
}

export function AnalysisInspector({ instance, address, close, revision, part = 'instruction' }: Props) {
  const [tab, setTab] = useState(part);
  const first = useRef<HTMLButtonElement>(null);
  const [instruction, setInstruction] = useState<InstructionInfo>();
  const [fn, setFunction] = useState<FunctionInfo>();
  const [error, setError] = useState('');
  // why the last edit of the function was refused.
  const [problem, setProblem] = useState('');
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
  const choice = useRef<HTMLSelectElement>(null);
  useFocusAfter(busy, choice);

  useEffect(() => {
    let current = true;
    // what is shown stays until the new record is there.
    const show = (instruction?: InstructionInfo, fn?: FunctionInfo, error = '') => {
      if (!current) return;
      setInstruction(instruction);
      setFunction(fn);
      setError(error);
    };
    const fail = (error: unknown) => show(undefined, undefined, reasonOf(error));
    if (tab === 'instruction') void instance.describeInstruction(address).then(info => show(info, undefined), fail);
    if (tab === 'function') {
      void instance.describeFunction(address).then(info => show(undefined, info), fail);
      void instance.executeCommandDetailed('tj').then(report => {
        const rows = readTable('tj', report, instance.currentFile?.target) as TypeRow[];
        if (current) setTypes(rows);
      }).catch(error => { if (current) toast.error('The types here have no links. ' + reasonOf(error)); });
    }
    return () => { current = false; };
  }, [instance, address, tab, revision]);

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
        if (!await confirmed('Remove the analysis for ' + fn?.record.name + '?', { accept: 'Remove', danger: true, text: 'The bytes stay as they are. You can restore an older snapshot.' })) return;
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
      setProblem('');
      const { changed, delta, function: after } = await instance.editFunction(fn?.address ?? address, edit);
      setFunction(after);
      toast.success(changed ? withDelta('Function updated', delta) : 'No change');
      setAction('');
    } catch (error) {
      setProblem(reasonOf(error));
    } finally {
      setBusy(false);
    }
  }

  const label = action && labels[action];
  const note = action && notes[action === 'no-return' && fn?.record.noreturn ? 'returns' : action];
  const info = tab === 'instruction' ? instruction : fn;
  const op = instruction?.record;
  return (
    <Dialog open onOpenChange={next => { if (!next && !busy) close(); }}>
      <DialogPanel focusFirst={first} title={'Analysis at ' + formatAddressShort(address)} width="lg" tall className="space-y-3"
        text="Inspect the instruction, its overrides or the containing function, or run the code from here on test values."
        actions={(tab === 'instruction' || tab === 'function') && info && <Button variant="outline" onClick={() => downloadBytes(
          new TextEncoder().encode(JSON.stringify(info, null, 2)), tab + '-' + info.address + '.json')}>Export JSON</Button>}>
        <div className="scrollbar-hidden sticky -top-1 z-10 -mx-5 -mt-1 flex overflow-x-auto border-b border-rule bg-raised px-5 pt-1 low:static">
          {(Object.keys(parts) as InspectorPart[]).map(id => (
            <button key={id} ref={id === part ? first : undefined} type="button" aria-pressed={tab === id} disabled={busy} onClick={() => { setTab(id); setAction(''); setError(''); setProblem(''); }}
              className={cn('h-field shrink-0 border-b-2 px-2.5 focus-visible:-outline-offset-2 disabled:text-ink-3', tab === id ? 'border-ink font-semibold' : 'border-transparent text-ink-2 hover:text-ink')}><span className="steady" data-text={parts[id]}>{parts[id]}</span></button>
          ))}
        </div>
        {tab === 'overrides'
          ? <DecodeOverrides instance={instance} address={address} revision={revision} busy={busy} setBusy={setBusy} />
          : tab === 'evaluate' ? <CodeEvaluation instance={instance} address={address} revision={revision} />
          : error ? <p role="alert" className="text-danger [overflow-wrap:anywhere]">{error}</p> : info === undefined
            ? <p role="status">Reading Rizin analysis…</p>
            : info === null && <p>No {tab} record at this address.</p>}
        {tab === 'instruction' && op && <article className="space-y-3">
          <div translate="no" className="space-y-1 font-mono [overflow-wrap:anywhere]">
            <p>{stripAnsi(String(op.disasm ?? op.opcode ?? ''))}</p>
            <Facts of={[String(op.bytes), byteCount(Number(op.size)), String(op.type)]} />
          </div>
          {op.description != null && <p>{String(op.description)}</p>}
          <Effects effects={instruction.effects} />
          {[['Operands', op.opex], ['ESIL', op.esil], ['RzIL', op.rzil], ['Instruction from Rizin', op]].map(([title, value]) =>
            <Part key={String(title)} title={String(title)} open={title === 'Operands'}>
              {value ? <pre translate="no" className={code}>{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</pre>
                : <p className="text-ink-2">The decoder returned no data for this field.</p>}
            </Part>)}
        </article>}
        {tab === 'function' && fn && <article className="space-y-3">
          <div className="space-y-1">
            <div translate="no" className="font-mono [overflow-wrap:anywhere]"><Declaration text={fn.signature || fn.record.name} types={types} open={openType} /></div>
            <Facts of={[fn.address, byteCount(fn.record.size), fn.record.calltype || 'Unknown calling convention']} />
          </div>
          {fn.variables.length > 0 && <table aria-label="Function variables" className="w-full text-left">
            <thead><tr>{['Name', 'Type', 'Kind', 'Storage'].map(name => <th key={name} scope="col" className={head}>{name}</th>)}</tr></thead>
            <tbody translate="no" className="font-mono text-xs leading-5">{fn.variables.map(item => <tr key={item.name}>
              <td className={cell}>{item.name}</td><td className={cell}><Declaration text={item.type} types={types} open={openType} /></td><td className={cn(cell, 'whitespace-nowrap')}>{item.arg ? 'Argument' : 'Local'}</td>
              <td className={cell}>{variablePlace(item.storage as Parameters<typeof variablePlace>[0])}</td>
            </tr>)}</tbody>
          </table>}
          <Part title={'Blocks (' + fn.blocks.length + ')'}>
            <ul aria-label="Function blocks">{fn.blocks.map(item =>
              <li key={item.address} className="flex flex-wrap items-center gap-x-3 py-0.5">
                <span className="font-mono text-xs">{formatAddressShort(item.address)}</span>
                <span>{byteCount(item.size)}</span>
                {item.jump && <span>jumps to <span className="font-mono text-xs">{formatAddressShort(item.jump)}</span></span>}
                {item.fail && <span>or continues at <span className="font-mono text-xs">{formatAddressShort(item.fail)}</span></span>}
                {instance.hasApplyProject && item.address !== fn.address && <Button size="sm" variant="outline" className="ml-auto" disabled={busy}
                  aria-label={'Remove the block at ' + formatAddressShort(item.address)}
                  onClick={() => void apply({ kind: 'remove-block', address: item.address })}>Remove</Button>}
              </li>)}</ul>
          </Part>
          <Part title="Function from Rizin">
            <pre translate="no" className={code}>{JSON.stringify(fn.record, null, 2)}</pre>
          </Part>
        </article>}
        {tab === 'function' && fn !== undefined && !error && instance.hasApplyProject &&
          <form className={form} onSubmit={submit}>
            <Field label="Function edit">
              {props => <Select {...props} ref={choice} value={action} disabled={busy}
                onChange={event => {
                  const change = event.target.value as Action;
                  setAction(change);
                  setProblem('');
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
              </Select>}
            </Field>
            {(action === 'rename-variable' || action === 'variable-type') && <Field label="Variable">
              {props => <Select {...props} required value={variable} disabled={busy} onChange={event => {
                setVariable(event.target.value);
                if (action === 'variable-type') setValue(fn?.variables.find(item => item.name === event.target.value)?.type ?? '');
              }}>
                <option value="">Choose a variable</option>
                {fn?.variables.map(item => <option key={item.name}>{item.name}</option>)}
              </Select>}
            </Field>}
            {label && <Field label={label} problem={problem} className={action === 'rename-variable' || action === 'variable-type' ? all : undefined}>
              {props => <Input {...props} {...asTyped} className="font-mono" value={value} onChange={event => setValue(event.target.value)} disabled={busy} required maxLength={action === 'variable-type' ? 512 : 255} />}
            </Field>}
            {action === 'add-block' && <>
              <Field label="Block bytes" className={all}>
                {props => <Input {...props} type="number" min={1} max={65536} value={block.size} disabled={busy} required
                  onChange={event => setBlock({ ...block, size: event.target.value })} />}
              </Field>
              <Field label="Jump target" hint="Blank uses the last instruction.">
                {props => <Input {...props} {...asTyped} className="font-mono" value={block.jump} disabled={busy} maxLength={18}
                  onChange={event => setBlock({ ...block, jump: event.target.value })} />}
              </Field>
              <Field label="Next block without the jump" hint="Blank uses the last instruction.">
                {props => <Input {...props} {...asTyped} className="font-mono" value={block.fail} disabled={busy} maxLength={18}
                  onChange={event => setBlock({ ...block, fail: event.target.value })} />}
              </Field>
            </>}
            {note && <p className={cn(all, 'text-ink-2')}>{note}</p>}
            {action === 'prototype' && <>
              <Field label="Return type" className={all}>
                {props => <Input {...props} {...asTyped} className="font-mono" value={returns} onChange={event => setReturns(event.target.value)} disabled={busy} required maxLength={128} />}
              </Field>
              {parameters.map((param, index) => <div key={index} className={cn(all, 'flex flex-wrap items-end gap-2')}>
                <Field label={'Argument ' + (index + 1) + ' name'} className="min-w-24 flex-1">
                  {props => <Input {...props} {...asTyped} className="font-mono" value={param.name} disabled={busy} required maxLength={120}
                    onChange={event => setParameters(items => items.map((item, i) => i === index ? { ...item, name: event.target.value } : item))} />}
                </Field>
                <Field label={'Argument ' + (index + 1) + ' type'} className="min-w-24 flex-1">
                  {props => <Input {...props} {...asTyped} className="font-mono" value={param.type} disabled={busy} required maxLength={512}
                    onChange={event => setParameters(items => items.map((item, i) => i === index ? { ...item, type: event.target.value } : item))} />}
                </Field>
                <Button variant="outline" type="button" disabled={busy}
                  onClick={() => setParameters(items => items.filter((_, i) => i !== index))}>Remove argument {index + 1}</Button>
              </div>)}
              <div className={cn(all, 'flex flex-wrap items-center gap-x-4 gap-y-1')}>
                <Button type="button" size="sm" variant="outline" disabled={busy || parameters.length >= 16}
                  onClick={() => setParameters(items => [...items, { name: '', type: '' }])}>Add argument</Button>
                <Check label="Takes more arguments (...)" checked={variadic} disabled={busy} onChange={event => setVariadic(event.target.checked)} />
              </div>
            </>}
            {problem && !label && <p role="alert" className={cn(all, 'text-xs text-danger [overflow-wrap:anywhere]')}>{problem}</p>}
            {action && <Button type="submit" className={cn(all, 'justify-self-start')} disabled={busy}>{busy ? 'Saving…' : 'Apply edit'}</Button>}
          </form>}
        {type && type !== 'import' && <TypeWorkspace key={type.name} rizin={instance} selection={type} address={address}
          close={() => setType(undefined)} onEdit={setType} />}
      </DialogPanel>
    </Dialog>
  );
}

// the number that each operation takes.
const amounts: Partial<Record<InstructionEdit['kind'], { label: string; hint?: string }>> = {
  size: { label: 'Instruction bytes', hint: 'Blank clears the hint.' },
  'mark-data': { label: 'Data bytes', hint: 'Up to 65,536.' },
  'mark-items': { label: 'How many numbers', hint: 'Up to 4,096.' },
  'mark-string': { label: 'Text bytes', hint: 'Blank ends at the first zero.' },
  'mark-format': { label: 'Record bytes', hint: 'Blank takes the size of the format.' },
  'clear-data': { label: 'Bytes', hint: 'Blank clears the mark that starts here.' },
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
  const [problem, setProblem] = useState('');
  const shown = action === 'number-base' || action === 'enum' || action === 'member';
  const submit = useRef<HTMLButtonElement>(null);
  useFocusAfter(busy, submit);

  useEffect(() => {
    if (action !== 'enum' && action !== 'member') return;
    let current = true;
    const report = action === 'enum' ? 'tej' : 'tsj';
    void instance.executeCommandDetailed(report).then(answer => {
      if (current) setNames((readTable(report, answer) as { name: string }[]).map(({ name }) => name));
    }).catch(failure => {
      if (!current) return;
      setNames([]);
      setError('The names could not be read. ' + (reasonOf(failure)));
    });
    return () => { current = false; };
  }, [action, instance]);

  useEffect(() => {
    let current = true;
    const show = (data?: typeof overrides, error = '') => {
      if (!current) return;
      setOverrides(data);
      setError(error);
    };
    void instance.describeDecodeOverrides(address).then(data => show(data),
      failure => show(undefined, reasonOf(failure)));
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
    setProblem('');
    try {
      const result = await instance.editInstruction(address, chosen());
      setOverrides(result.overrides);
      toast.success(result.changed ? withDelta('Analysis override saved', result.delta) : 'No change');
    } catch (failure) {
      setProblem(reasonOf(failure));
    } finally {
      setBusy(false);
    }
  }

  const { hint, type } = overrides ?? {};
  // utf-16 and utf-32 text always ends at its first zero.
  const wide = action === 'mark-string' && (encoding === 'utf16' || encoding === 'utf32');
  const amount = wide ? undefined : amounts[action];
  return (
    <section className="space-y-3">
      {error && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{error}</p>}
      {overrides ? <>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [&>dt]:text-ink-2">
          <dt>Shown as</dt><dd translate="no" className="font-mono text-xs leading-5 [overflow-wrap:anywhere]">{overrides.instruction}</dd>
          <dt>Instruction size hint</dt><dd>{String(hint?.size ?? 'Automatic')}</dd>
          <dt>Decoder bits hint</dt><dd>{String(hint?.bits ?? 'Automatic')}</dd>
          <dt>Branch target</dt><dd>{hint?.jump == null ? 'Automatic'
            : (hint.type === 'call' ? 'Calls ' : 'Jumps to ') + formatAddressShort(hint.jump as Address)}</dd>
          <dt>Number or offset</dt><dd className="[overflow-wrap:anywhere]">{operandText(hint).replace(/^./, first => first.toUpperCase()) || 'Automatic'}</dd>
          <dt>Marks</dt><dd className="[overflow-wrap:anywhere]">{overrides.data.length ? overrides.data.map(mark =>
            formatAddressShort(mark.offset) + ' ' + { Cd: 'data', Cs: 'text "' + mark.name + '"', Cf: 'record ' + mark.name }[mark.type]
              + ', ' + byteCount(mark.size)).join('; ') : 'None'}</dd>
          {type && <><dt>Type</dt><dd translate="no" className="[overflow-wrap:anywhere]">{type.type + ' as ' + type.name}</dd></>}
        </dl>
        {type && overrides.data.some(mark => BigInt(mark.offset) >= BigInt(type.address)) && <p>
          The listing shows this type instead of the marks that start in it. To see the marks, remove the type under Typed addresses.</p>}
        {instance.hasApplyProject && <form className={form} onSubmit={apply}>
          <Field label="Operation">
            {props => <Select {...props} value={action} disabled={busy}
              onChange={event => { setAction(event.target.value as InstructionEdit['kind']); setValue(''); setPlace(0); setProblem(''); }}>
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
            </Select>}
          </Field>
          {action === 'bits' ? <Field label="Bits" hint="Applies from this address through the next bits hint.">
            {props => <Select {...props} value={value} disabled={busy} onChange={event => setValue(event.target.value)}>
              <option value="">Clear hint</option>
              <option value="16">16</option><option value="32">32</option><option value="64">64</option>
            </Select>}
          </Field> : action === 'target' ? <>
            <Field label="Instruction">
              {props => <Select {...props} value={branch} disabled={busy} onChange={event => setBranch(event.target.value as typeof branch)}>
                <option value="jump">Jumps to the target</option>
                <option value="call">Calls the target</option>
              </Select>}
            </Field>
            <Field label="Target address" hint="Blank clears it. The function around this instruction is analyzed again." className={all}>
              {props => <Input {...props} {...asTyped} className="font-mono" value={value} disabled={busy} maxLength={18} onChange={event => setValue(event.target.value)} />}
            </Field>
          </> : shown ? <>
            {action === 'number-base' ? <Field label="Base">
              {props => <Select {...props} value={value} disabled={busy} onChange={event => setValue(event.target.value)}>
                <option value="">Clear hint</option>
                {numberBases.map(base => <option key={base} value={base}>{baseLabels[base]}</option>)}
              </Select>}
            </Field> : <Field label={action === 'enum' ? 'Enum' : 'Structure or member'}
              hint={action === 'enum' ? 'Blank clears it.' : 'Blank clears it. With only the name of a structure, Rizin shows its member at the offset.'}>
              {props => <Input {...props} {...asTyped} className="font-mono" list="operand-names" value={value} disabled={busy} maxLength={128}
                placeholder={action === 'member' ? 'point or point.y' : undefined} onChange={event => setValue(event.target.value)} />}
            </Field>}
            <datalist id="operand-names">{names.map(name => <option key={name} value={name} />)}</datalist>
            <Field label="Applies to">
              {props => <Select {...props} value={place} disabled={busy} onChange={event => setPlace(Number(event.target.value))}>
                <option value={0}>First number of the instruction</option><option value={1}>Second number</option><option value={2}>Third number</option>
              </Select>}
            </Field>
          </> : <>
            {action === 'mark-items' && <Field label="Bytes of a number">
              {props => <Select {...props} value={itemSize} disabled={busy} onChange={event => setItemSize(Number(event.target.value) as typeof itemSize)}>
                <option>1</option><option>2</option><option>4</option><option>8</option>
              </Select>}
            </Field>}
            {action === 'mark-string' && <Field label="Encoding" hint={wide ? 'The text ends at its first zero.' : undefined}>
              {props => <Select {...props} value={encoding} disabled={busy} onChange={event => setEncoding(event.target.value as TextEncoding)}>
                <option value="utf8">UTF-8</option><option value="8bit">ASCII or other 8-bit</option>
                <option value="utf16">UTF-16</option><option value="utf32">UTF-32</option>
              </Select>}
            </Field>}
            {action === 'mark-format' && <Field label="Format" hint="Such as x4d2 id count">
              {props => <Input {...props} {...asTyped} className="font-mono" value={format} disabled={busy} required maxLength={512} onChange={event => setFormat(event.target.value)} />}
            </Field>}
            {amount && <Field label={amount.label} hint={amount.hint}>
              {props => <Input {...props} type="number" min={1} max={action === 'size' ? 32 : action === 'mark-items' ? 4096 : 65536} required={action === 'mark-data' || action === 'mark-items'}
                value={value} disabled={busy} onChange={event => setValue(event.target.value)} />}
            </Field>}
          </>}
          {problem && <p role="alert" className={cn(all, 'text-xs text-danger [overflow-wrap:anywhere]')}>{problem}</p>}
          <Button ref={submit} type="submit" className={cn(all, 'justify-self-start')} disabled={busy}>{busy ? 'Saving…' : 'Apply override'}</Button>
        </form>}
      </> : !error && <p role="status">Reading decode overrides…</p>}
    </section>
  );
}
