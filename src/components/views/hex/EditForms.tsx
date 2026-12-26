import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { confirmed } from '@/lib/ask';
import { bytesFrom, countText, rangeText } from '@/lib/hex/text';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/library';
import { toast } from '@/lib/toast';
import { halfWidth } from '../../../../mcp/src/location';
import { forgets, LOST } from './edits';

function whole(text: string) {
  const number = halfWidth(text).trim();
  return /^(?:[0-9]+|0x[0-9a-f]+)$/i.test(number) ? Number(number) : NaN;
}

interface FormProps {
  rizin: RizinInstance;
  close: () => void;
}

function Form({ label, action, note, busy, apply, close, children }: { label: string; action: string; note: string; busy: boolean; apply: () => Promise<unknown>; close: () => void; children: ReactNode }) {
  return (
    <form aria-label={label} className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-rule bg-chrome px-2 py-1.5"
      onKeyDown={event => {
        if (event.key !== 'Escape' || busy) return;
        event.preventDefault();
        close();
      }}
      onSubmit={event => {
        event.preventDefault();
        if (!busy) void apply();
      }}>
      {children}
      <Button size="sm" type="submit" loading={busy}>{action}</Button>
      <Button size="sm" variant="outline" type="button" disabled={busy} onClick={close}>Cancel</Button>
      <span className="text-ink-2">{note}</span>
    </form>
  );
}

function Entry({ label, className, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return <label className="flex items-center gap-2">{label}<input className={'field sm font-mono ' + className} autoComplete="off" autoCapitalize="none" spellCheck={false} {...props} /></label>;
}

// runs one edit at a time and says why it failed.
function useEdit() {
  const [busy, setBusy] = useState(false);
  return { busy, run: async (edit: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await edit();
    } catch (error) {
      toast.error(reasonOf(error));
    }
    setBusy(false);
  } };
}

export function ResizeForm({ rizin, size, close, done }: FormProps & { size: number; done: () => void }) {
  const [wanted, setWanted] = useState(String(size));
  const [fill, setFill] = useState('00');
  const { busy, run } = useEdit();

  const apply = async () => {
    const next = whole(wanted);
    const filled = halfWidth(fill);
    if (!(next >= 1)) return toast.error('Enter a size of at least 1 byte.');
    if (next === size) return close();
    if (next > size && !/^[0-9a-f]{2}$/i.test(filled)) return toast.error('Enter a two-digit hex fill byte.');
    const delta = Math.abs(next - size);
    const [question, accept] = next < size ? ['Remove the last', 'Remove'] : ['Append', 'Append'];
    const text = forgets(delta) ? LOST : undefined;
    if ((next < size || text) && !await confirmed(`${question} ${countText(delta)}?`, { accept, danger: true, text })) return;
    await run(async () => {
      await rizin.resizeFile(next, next > size ? parseInt(filled, 16) : 0);
      close();
      done();
    });
  };

  return (
    <Form label="Resize" action="Apply size" note="Changes the end of the file. Existing headers and annotations stay in place." busy={busy} apply={apply} close={close}>
      <Entry label="New size in bytes" autoFocus className="w-28" inputMode="numeric" value={wanted} readOnly={busy} onChange={event => setWanted(event.target.value)} />
      {whole(wanted) > size && <Entry label="Fill byte (hex)" className="w-12" maxLength={2} value={fill} readOnly={busy} onChange={event => setFill(event.target.value)} />}
    </Form>
  );
}

// a pattern over the selected bytes, or new bytes before the first of them.
export function PatternForm({ rizin, kind, size, from, to, close, done }: FormProps & {
  kind: 'fill' | 'insert'; size: number; from: number; to: number; done: (from: number, to: number) => void;
}) {
  const [text, setText] = useState('00');
  // as many as the pattern has until somebody says otherwise.
  const [wanted, setWanted] = useState<string | null>(null);
  const { busy, run } = useEdit();
  const pattern = bytesFrom(text);
  const verb = kind === 'fill' ? 'Fill' : 'Insert';
  const count = kind === 'fill' ? to - from : wanted === null ? pattern.length : whole(wanted);

  const apply = async () => {
    if (!pattern.length) return toast.error('Enter the bytes as hex digits or as text.');
    if (!(count >= 1)) return toast.error('Enter how many bytes to insert.');
    // all that moves is part of an edit.
    const lost = forgets(kind === 'fill' ? 2 * count : 2 * (size - from) + count);
    if (lost && !await confirmed(`${verb} ${countText(count)}?`, { accept: verb, danger: true, text: LOST })) return;
    await run(async () => {
      await rizin.spliceFile(from, kind === 'fill' ? count : 0, count, pattern);
      close();
      done(from, from + count);
    });
  };

  return (
    <Form label={kind === 'fill' ? 'Fill range' : 'Insert bytes'} action={verb} busy={busy} apply={apply} close={close}
      note={kind === 'fill' ? 'Fills ' + rangeText(from, to) + '.' : `New bytes before 0x${from.toString(16)}. What follows moves, headers and annotations stay in place.`}>
      <Entry label="Bytes or text" autoFocus className="w-40" value={text} readOnly={busy} onChange={event => setText(event.target.value)} />
      {kind === 'insert' && <Entry label="Count" className="w-24" inputMode="numeric" value={wanted ?? String(pattern.length)} readOnly={busy} onChange={event => setWanted(event.target.value)} />}
    </Form>
  );
}
