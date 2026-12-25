import { useEffect, useRef, useState, type FormEvent } from 'react';
import { byteCount } from '../../../mcp/src/changeLog';
import { mostSteps, type EvaluatedCode, type EvaluatedStep } from '../../../mcp/src/instructionState';
import { Button, Input } from '@/components/ui';
import { useKept } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { evaluateCode, readStart } from '@/lib/rizin/evaluate';
import { formatAddressShort } from '@/lib/utils/format';

const changesOf = ({ changes, memory }: EvaluatedStep) => [
  ...Object.entries(changes).map(([name, value]) => name + ' = ' + value),
  ...memory.map(({ kind, address, bytes, value }) => `${kind === 'read' ? 'reads' : 'writes'} ${value} (${byteCount(bytes)}) at ${address}`),
].join(', ');

export function CodeEvaluation({ instance, address, revision }: { instance: RizinInstance; address: Address; revision: number }) {
  const [registers, setRegisters] = useKept('Evaluate/registers', '');
  const [memory, setMemory] = useKept('Evaluate/memory', '');
  const [steps, setSteps] = useKept('Evaluate/steps', '32');
  const [result, setResult] = useState<EvaluatedCode>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const job = useRef<AbortController>(null);

  // an answer belongs to the bytes and the analysis it was made with.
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
      if (!signal.aborted) setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  function stop() {
    job.current?.abort();
    setBusy(false);
  }

  return <div className="space-y-3 text-sm">
    <form className="space-y-2 rounded border p-3" onSubmit={event => void evaluate(event)}>
      <p className="text-xs text-muted-foreground">Runs the code from here in a copy of the project, on the machine that Rizin emulates. Each run starts with these values again, and the project stays as it is.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-xs">Registers, one per line
          <textarea rows={3} value={registers} disabled={busy} spellCheck={false} placeholder="name = 0x10"
            className="mt-1 w-full rounded border bg-background p-2 font-mono" onChange={event => setRegisters(event.target.value)} />
        </label>
        <label className="block text-xs">Memory, one block per line
          <textarea rows={3} value={memory} disabled={busy} spellCheck={false} placeholder={'0x70000 = 68 69 00\n0x71000 = 64 bytes'}
            className="mt-1 w-full rounded border bg-background p-2 font-mono" onChange={event => setMemory(event.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="block text-xs">Steps
          <Input className="h-8 w-24" type="number" min={1} max={mostSteps} required value={steps} disabled={busy} onChange={event => setSteps(event.target.value)} />
        </label>
        <Button size="sm" type="submit" disabled={busy}>{busy ? 'Evaluating…' : 'Evaluate'}</Button>
        {busy && <Button size="sm" type="button" variant="outline" onClick={stop}>Stop</Button>}
      </div>
    </form>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {result && <>
      <div role="status" className="space-y-1">
        <p>{result.steps.length === 1 ? '1 step' : result.steps.length + ' steps'}, ended at <span className="font-mono">{formatAddressShort(result.next)}</span>. {result.reason}</p>
        {result.assumed.length > 0 && <p className="text-xs text-muted-foreground">Read without a value from you, so zero at the start: <span className="font-mono">{result.assumed.join(', ')}</span></p>}
        {result.stack && <p className="text-xs text-muted-foreground">{byteCount(result.stack.bytes)} of zeros at <span className="font-mono">{formatAddressShort(result.stack.address)}</span> serve as the stack.</p>}
      </div>
      {result.registers.length > 0 && <table aria-label="Registers" className="w-full text-left text-xs">
        <thead><tr><th scope="col">Register</th><th scope="col">Start</th><th scope="col">End</th></tr></thead>
        <tbody className="font-mono">{result.registers.map(({ name, before, after }) => <tr key={name} className="border-t">
          <td className="py-1">{name}</td><td>{before}</td><td className={before === after ? 'text-muted-foreground' : undefined}>{after}</td>
        </tr>)}</tbody>
      </table>}
      {result.steps.length > 0 && <table aria-label="Steps" className="w-full text-left text-xs">
        <thead><tr><th scope="col">Address</th><th scope="col">Instruction</th><th scope="col">Changes</th></tr></thead>
        <tbody className="font-mono">{result.steps.map((step, i) => <tr key={i} className="border-t align-top">
          <td className="py-1 pr-3">{formatAddressShort(step.address)}</td><td className="py-1 pr-3">{step.instruction}</td><td className="break-words py-1">{changesOf(step)}</td>
        </tr>)}</tbody>
      </table>}
    </>}
  </div>;
}
