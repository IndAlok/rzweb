import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { byteCount } from '../../../mcp/src/changeLog';
import { mostSteps, type EvaluatedCode, type EvaluatedStep } from '../../../mcp/src/instructionState';
import { Button, Field, Input } from '@/components/ui';
import { useKept } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { evaluateCode, readStart } from '@/lib/rizin/evaluate';
import { reasonOf } from '@/lib/reasons';
import { cn } from '@/lib/utils';
import { formatAddressShort } from '@/lib/utils/format';

const changesOf = ({ changes, memory }: EvaluatedStep) => [
  ...Object.entries(changes).map(([name, value]) => name + ' = ' + value),
  ...memory.map(({ kind, address, bytes, value }) => `${kind === 'read' ? 'reads' : 'writes'} ${value} (${byteCount(bytes)}) at ${address}`),
].join(', ');

const row = 'border-t border-rule align-top';
const cell = 'py-1 pr-3 last:pr-0';

const Place = ({ at }: { at: Address }) => <span className="font-mono text-xs">{formatAddressShort(at)}</span>;

function Rows({ name, heads, children }: { name: string; heads: string[]; children: ReactNode }) {
  return (
    <table aria-label={name} className="w-full text-left">
      <thead><tr>{heads.map(head => <th key={head} scope="col" className="pb-1 pr-3 font-normal text-ink-2 last:pr-0">{head}</th>)}</tr></thead>
      <tbody className="font-mono text-xs leading-5">{children}</tbody>
    </table>
  );
}

export function CodeEvaluation({ instance, address, revision }: { instance: RizinInstance; address: Address; revision: number }) {
  const [registers, setRegisters] = useKept('Evaluate/registers', '');
  const [memory, setMemory] = useKept('Evaluate/memory', '');
  const [steps, setSteps] = useKept('Evaluate/steps', '32');
  const [result, setResult] = useState<EvaluatedCode>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController>(null);

  // an answer is only valid for the bytes and analysis it was made with.
  useEffect(() => {
    setResult(undefined);
    setError('');
    setBusy(false);
    return () => job.current?.abort();
  }, [instance, address, revision]);

  async function evaluate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { signal } = job.current = new AbortController();
    setBusy(true);
    setResult(undefined);
    setError('');
    try {
      const found = await evaluateCode(instance, { address, ...readStart(registers, memory), steps: Number(steps) }, signal);
      if (!signal.aborted) setResult(found);
    } catch (failure) {
      if (!signal.aborted) setError(reasonOf(failure));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  function stop() {
    job.current?.abort();
    setBusy(false);
  }

  return <div className="space-y-4">
    <form className="grid gap-3" onSubmit={event => void evaluate(event)}>
      <p className="max-w-prose text-ink-2">Runs the code from here in a copy of the project, on the machine that Rizin emulates. Each run starts with these values again, and the project stays as it is.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Registers" hint="One per line. What has no value starts at zero.">
          {props => <textarea {...props} rows={3} value={registers} disabled={busy} spellCheck={false} autoCapitalize="off" placeholder="name = 0x10"
            className="field w-full font-mono text-xs" onChange={event => setRegisters(event.target.value)} />}
        </Field>
        <Field label="Memory" hint="One block per line, as bytes or as a number of zeros.">
          {props => <textarea {...props} rows={3} value={memory} disabled={busy} spellCheck={false} autoCapitalize="off" placeholder={'0x70000 = 68 69 00\n0x71000 = 64 bytes'}
            className="field w-full font-mono text-xs" onChange={event => setMemory(event.target.value)} />}
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Steps at most" className="w-28">
          {props => <Input {...props} type="number" min={1} max={mostSteps} required value={steps} disabled={busy} onChange={event => setSteps(event.target.value)} />}
        </Field>
        <Button type="submit" disabled={busy}>{busy ? 'Evaluating…' : 'Evaluate'}</Button>
        {busy && <Button type="button" variant="outline" onClick={stop}>Stop</Button>}
      </div>
    </form>
    {error && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{error}</p>}
    {result && <>
      <div role="status" className="space-y-1">
        <p>{result.steps.length === 1 ? '1 step' : result.steps.length + ' steps'}, ended at <Place at={result.next} />. {result.reason}</p>
        {result.assumed.length > 0 && <p className="text-xs text-ink-2">Read without a value from you, so zero at the start: <span className="font-mono">{result.assumed.join(', ')}</span></p>}
        {result.stack && <p className="text-xs text-ink-2">{byteCount(result.stack.bytes)} of zeros at <Place at={result.stack.address} /> serve as the stack.</p>}
        <p className="text-xs text-ink-2">{result.compared}</p>
      </div>
      {result.registers.length > 0 && <Rows name="Registers" heads={['Register', 'Start', 'End']}>
        {result.registers.map(({ name, before, after }) => <tr key={name} className={row}>
          <td className={cell}>{name}</td><td className={cn(cell, 'text-ink-2')}>{before}</td><td className={cn(cell, before === after ? 'text-ink-2' : 'font-semibold')}>{after}</td>
        </tr>)}
      </Rows>}
      {result.steps.length > 0 && <Rows name="Steps" heads={['Address', 'Instruction', 'Changes']}>
        {result.steps.map((step, i) => <tr key={i} className={row}>
          <td className={cn(cell, 'text-ink-3')}>{formatAddressShort(step.address)}</td><td className={cell}>{step.instruction}</td><td className={cn(cell, '[overflow-wrap:anywhere]')}>{changesOf(step)}</td>
        </tr>)}
      </Rows>}
    </>}
  </div>;
}
