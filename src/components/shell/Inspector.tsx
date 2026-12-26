import { Copy, X } from 'lucide-react';
import { createContext, memo, useContext, type ReactNode } from 'react';
import { Button, OriginalName } from '@/components/ui';
import { useEngineData, useReferences, useSettled } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import type { Address } from '@/lib/rizin/analysisModel';
import { address64 } from '@/lib/rizin/mappedPage';
import { formatAddressShort } from '@/lib/utils/format';
import { visibleText } from '@/lib/visibleText';
import { cn } from '@/lib/utils';
import type { RzSection } from '@/types/rizin';
import { variablePlace } from '../../../mcp/src/annotationComparison';
import type { InstructionEffects } from '../../../mcp/src/instructionEffects';
import { bitsOf, effectWords, formsOf, operandValues, pointsInto, signedHex } from './facts';

interface InspectorProps {
  instance: RizinInstance;
  address: Address;
  revision: number;
  // the start of the function around the address.
  fn: Address | null;
  sections: readonly RzSection[];
  bits: number;
  mark?: string;
  open: (address: Address) => void;
  copy: (text: string) => void;
  edit: () => void;
  onComment: () => void;
  onReferences: () => void;
  // only where nothing else closes it.
  close?: () => void;
}

const MOST = 8;
// the cursor rests before the engine is asked.
const REST = 140;

const PartTitle = createContext('');

function Part({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section aria-label={title} className="border-b border-rule px-3.5 pb-3 pt-2.5 last:border-0">
      <div className="mb-1 flex h-5 items-center justify-between gap-2"><h3 className="font-semibold">{title}</h3>{action}</div>
      <PartTitle.Provider value={title.toLowerCase()}>{children}</PartTitle.Provider>
    </section>
  );
}

function Fact({ name, label = name, value, copy, wide, children }: { name: string; label?: string; value: string; copy: (text: string) => void; wide?: boolean; children?: ReactNode }) {
  return (
    <div className={cn('group/fact flex min-h-5 items-start gap-x-2', wide && 'flex-wrap pb-1')}>
      <dt className={cn('text-ink-2', wide ? 'flex-1' : 'w-[92px] shrink-0')}>{name}</dt>
      <dd translate="no" className={cn('min-w-0 select-text font-mono text-xs leading-5 [overflow-wrap:anywhere]', wide ? 'order-last basis-full' : 'flex-1')}>{children ?? value}</dd>
      <button type="button" aria-label={`Copy ${useContext(PartTitle)} ${label.toLowerCase()}`} title="Copy" onClick={() => copy(value)}
        className="grid h-5 w-5 shrink-0 place-items-center rounded-sm text-ink-3 opacity-0 hover:bg-line hover:text-ink focus-visible:opacity-100 group-hover/fact:opacity-100 pointer-coarse:opacity-100">
        <Copy size={12} strokeWidth={1.5} aria-hidden="true" />
      </button>
    </div>
  );
}

function Bits({ bytes, mask }: { bytes: string; mask: string }) {
  const rows = bitsOf(bytes, mask);
  if (!rows.length) return null;
  const operand = rows.flat().filter(({ fixed }) => !fixed).length;
  return (
    <div className="mb-2 mt-1.5 flex flex-wrap gap-x-2 gap-y-1.5" role="img" aria-label={`${rows.length * 8} bits, ${operand} of them for the operands`}>
      {rows.map((row, i) => (
        <span key={i} className="grid gap-0.5">
          <span className="flex gap-0.5">{row.map(({ on, fixed }, bit) => (
            <i key={bit} className={cn('h-[11px] w-[11px] border', fixed ? 'border-ink-3' : 'border-fill-data forced-colors:border-[Highlight]', on && (fixed ? 'bg-ink-2' : 'bg-fill-data forced-colors:bg-[Highlight]'))} />
          ))}</span>
          <span translate="no" className="font-mono text-2xs text-ink-3">{bytes.slice(i * 2, i * 2 + 2)}</span>
        </span>
      ))}
    </div>
  );
}

function Effects({ effects, copy }: { effects: InstructionEffects; copy: (text: string) => void }) {
  const { reads, changes, stack } = effectWords(effects);
  const withMemory = (registers: string, kind: 'read' | 'write') => [registers, effects.memory.includes(kind) && 'memory'].filter(Boolean).join(', ');
  return <>
    <Fact name="Reads" value={withMemory(reads, 'read') || 'nothing'} copy={copy} />
    <Fact name="Changes" value={withMemory(changes, 'write') || 'nothing'} copy={copy} />
    {effects.stack !== 0 && <Fact name="Stack pointer" value={stack} copy={copy} />}
  </>;
}

const text = (value: unknown) => value === undefined || value === null || value === '' ? '' : typeof value === 'number' ? value.toLocaleString('en-US').replace(/,/g, '\u202f') : String(value);

const amount = (count: unknown, one: string) => `${text(count ?? 0)} ${one}${count === 1 ? '' : 's'}`;

function Target({ instance, value, revision, open }: { instance: RizinInstance; value: Address; revision: number; open: (address: Address) => void }) {
  const { value: place } = useEngineData(instance, value, revision, rz => rz.describeAddress(value));
  const named = place?.fn ?? place?.flag ?? place?.section;
  const gap = named ? BigInt(value) - BigInt(named.address) : 0n;
  return (
    <button type="button" className="text-left text-func hover:underline" title={'Open ' + formatAddressShort(value)} onClick={() => open(value)}>
      {named ? visibleText(named.name) + (gap ? '+0x' + gap.toString(16) : '') : formatAddressShort(value)}<OriginalName name={place?.fn?.original} />
    </button>
  );
}

function References({ title, rows, open, more }: {
  title: string; rows: { addr: Address; name?: string; opcode?: string; type: string }[]; open: (address: Address) => void; more: () => void;
}) {
  return (
    <Part title={rows.length ? `${title} (${rows.length.toLocaleString()})` : title} action={rows.length > MOST && <Button variant="link" size="sm" className="h-5 text-ink-2" onClick={more}>Show all</Button>}>
      {rows.length ? (
        <ul translate="no" className="font-mono text-xs leading-5 pointer-coarse:leading-[30px]">
          {rows.slice(0, MOST).map(({ addr, name, opcode, type }, i) => (
            <li key={i} className="relative flex gap-3" title={[type, name, opcode].filter(Boolean).join('  ')}>
              <button type="button" className="shrink-0 text-ink-3 after:absolute after:inset-0 hover:text-ink hover:underline" onClick={() => open(addr)}>{formatAddressShort(addr)}</button>
              <p className="min-w-0 truncate">{name && <span className="text-func">{visibleText(name)}</span>} <span className="text-ink-2">{opcode}</span></p>
            </li>
          ))}
        </ul>
      ) : <p className="text-ink-2">None known.</p>}
    </Part>
  );
}

// what rizin knows about the place under the cursor.
export const Inspector = memo(function Inspector({ instance, address, revision, fn, sections, bits, mark, open, copy, edit, onComment, onReferences, close }: InspectorProps) {
  const at = useSettled(address, REST);
  const start = useSettled(fn, REST);
  const instruction = useEngineData(instance, at, revision, rz => rz.describeInstruction(at), true, 'instruction');
  const facts = useEngineData(instance, start, revision, rz => rz.describeFunction(start!), start !== null, 'function');
  const references = useReferences(instance, at, revision);
  const { value: comment, loading: reading, error: unread } = useEngineData(instance, at, revision, rz => rz.readComment(at), true, 'comment');
  const unlisted = references.error ?? references.value?.error;
  const record = instruction.value?.record as Record<string, unknown> | undefined;
  const about = facts.value?.record as Record<string, unknown> | undefined;
  const effects = instruction.value?.effects;
  const waiting = at !== address || instruction.loading;

  return (
    <aside aria-label="Inspector" aria-busy={waiting} className="flex h-full min-h-0 flex-col bg-sheet">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-rule pl-3.5 pr-2 max-sm:h-11 max-sm:pr-0.5">
        <h2 className="font-semibold">Inspector</h2>
        <p translate="no" className="min-w-0 flex-1 truncate text-right font-mono text-xs text-ink-3">{address64(address)}</p>
        <Button variant="ghost" size="sm" className="h-6 px-2 max-sm:min-w-11" title="Edit the analysis at this address" onClick={edit}>Edit</Button>
        {close && <Button variant="ghost" size="icon-sm" aria-label="Close inspector" onClick={close}><X size={16} strokeWidth={1.5} aria-hidden="true" /></Button>}
      </div>
      <div tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <Part title="Instruction">
          {record ? <>
            <p translate="no" className="select-text font-mono text-[13px] leading-5">{String(record.disasm ?? record.opcode ?? '')}</p>
            {!!record.description && <p className="text-ink-2">{String(record.description)}</p>}
            <Bits bytes={String(record.bytes ?? '')} mask={String(record.mask ?? '')} />
            <dl>
              <Fact name="Bytes" value={String(record.bytes ?? '').replace(/../g, '$& ').trim()} copy={copy} />
              {operandValues(record).map(({ value, displacement }) => {
                if (displacement) return (
                  <Fact key={'+' + value} name="Displacement" value={signedHex(value)} copy={copy}>{signedHex(value)} <span className="text-ink-2">{value.toString()}</span></Fact>
                );
                const { hex, decimal, signed, text: characters } = formsOf(value, bits);
                const target = pointsInto(value, sections);
                return (
                  <Fact key={hex} name="Value" label={'value ' + hex} value={hex} copy={copy}>
                    {hex} <span className="text-ink-2">{signed ?? decimal}</span>{characters && <span className="text-text"> '{characters}'</span>}
                    {target !== null && <><br /><Target instance={instance} value={target} revision={revision} open={open} /></>}
                  </Fact>
                );
              })}
              {!!record.type && record.type !== 'null' && <Fact name="Kind" value={[record.type, record.family !== 'cpu' && record.family].filter(Boolean).join(', ')} copy={copy} />}
              {effects && 'reads' in effects && <Effects effects={effects} copy={copy} />}
              {!!record.esil && <Fact name="ESIL" value={String(record.esil)} copy={copy} />}
            </dl>
            {effects?.missing && <p className="mt-1 text-xs text-ink-2">{'reads' in effects ? effects.missing : 'What it reads and changes: ' + effects.missing}</p>}
          </> : <p className="text-ink-2">{instruction.error ?? (waiting ? 'Reading…' : 'There is no instruction at this address.')}</p>}
        </Part>
        {facts.error && <Part title="Function"><p className="text-ink-2">{facts.error}</p></Part>}
        {about && start !== null && (
          <Part title="Function">
            <dl>
              <Fact name="Name" value={String(about.name)} copy={copy}>
                <button type="button" title={visibleText(String(about.name))} className="line-clamp-4 text-left text-func hover:underline" onClick={() => open(start)}>{visibleText(String(about.name))}</button>
              </Fact>
              {facts.value?.original && <Fact name="Original name" value={facts.value.original} copy={copy}><bdi>{visibleText(facts.value.original)}</bdi></Fact>}
              {!!facts.value?.signature && <Fact name="Signature" value={facts.value.signature} copy={copy} wide />}
              <Fact name="Range" value={`${formatAddressShort(about.minbound as Address)} to ${formatAddressShort(about.maxbound as Address)}`} copy={copy} />
              <Fact name="Size" value={amount(about.size, 'byte')} copy={copy} />
              <Fact name="Graph" value={[amount(about.nbbs, 'block'), amount(about.edges, 'edge'), amount(about.loops, 'loop')].join(', ')} copy={copy} />
              <Fact name="Complexity" value={text(about.cc)} copy={copy} />
              <Fact name="Stack frame" value={amount(about.stackframe, 'byte')} copy={copy} />
              {!!about.calltype && <Fact name="Convention" value={String(about.calltype)} copy={copy} />}
              <Fact name="Returns" value={about.noreturn ? 'never' : 'yes'} copy={copy} />
            </dl>
          </Part>
        )}
        {!!facts.value?.variables.length && start !== null && (
          <Part title="Arguments and variables">
            <ul translate="no" className="font-mono text-xs leading-5">
              {facts.value.variables.map(({ name, type, arg, storage }) => (
                <li key={name} className="flex gap-3" title={`${type} ${name}, ${arg ? 'argument' : 'variable'}`}>
                  <p className="min-w-0 flex-1 select-text truncate"><span className="text-ink-2">{type}</span> <span className={cn(arg && 'font-semibold')}>{name}</span></p>
                  <p className="shrink-0 text-ink-3">{variablePlace(storage as Parameters<typeof variablePlace>[0])}</p>
                </li>
              ))}
            </ul>
          </Part>
        )}
        {unlisted ? <Part title="References"><p className="text-ink-2">{unlisted}</p></Part> : references.value && <>
          <References title="References to here" rows={references.value.to} open={open} more={onReferences} />
          <References title="References from here" rows={references.value.from} open={open} more={onReferences} />
        </>}
        <Part title="Comment" action={<Button variant="link" size="sm" className="h-5 text-ink-2" onClick={onComment}>{comment ? 'Edit' : 'Add'}</Button>}>
          {comment ? <p className="select-text whitespace-pre-wrap [overflow-wrap:anywhere]">{comment}</p> : <p className="text-ink-2">{unread ?? (reading ? 'Reading…' : 'Nothing written here.')}</p>}
          {mark && <p className="mt-1 text-ink-2">Bookmarked as <span className="text-ink">{mark}</span></p>}
        </Part>
      </div>
    </aside>
  );
});
