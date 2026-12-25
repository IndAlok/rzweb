import { ArrowLeft } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, DialogPanel, Input } from '@/components/ui';
import { useEngineData, useMedia } from '@/hooks';
import { LETTERS, piecesOf } from '@/lib/hex/looks';
import { HEX } from '@/lib/hex/text';
import type { RizinInstance } from '@/lib/rizin';
import { address64 } from '@/lib/rizin/mappedPage';
import { parseLocation } from '@/lib/rizin/navigation';
import { SMALL } from '@/lib/screens';
import { CopyRange } from './CopyRange';

// one read of memory ends there.
const MOST_BYTES = 1 << 20;
const KEPT = 128;
const PAIRS = HEX.map(pair => pair + ' ');
// what the engine calls memory that it made itself.
const origins = { 'mmap.': 'zero-filled, not stored in the file', 'vmap.': 'made by the loader, can differ from the file' };

function Dump({ address, bytes, columns }: { address: string; bytes: Uint8Array; columns: number }) {
  // as wide as in the listing, or as its last address needs. a small screen has no room for zeros in front.
  const digits = Math.max(columns === 8 ? 0 : 8, (BigInt(address) + BigInt(bytes.length)).toString(16).length);
  return (
    <pre translate="no" aria-label="Mapped byte values" tabIndex={0} className="code max-w-full overflow-x-auto rounded border border-rule bg-sheet px-2 py-1">
      {Array.from({ length: Math.ceil(bytes.length / columns) }, (_, row) => {
        const part = bytes.subarray(row * columns, (row + 1) * columns);
        const start = (BigInt(address) + BigInt(row * columns)).toString(16);
        return (
          <span key={row}>
            <span className="text-ink-3">{'0'.repeat(digits - start.length)}</span><span className="text-ink-2">{start}</span>{'  '}
            {piecesOf(part, PAIRS).map(({ text, look }, i) => <span key={i} className={look}>{text}</span>)}{' '.repeat((columns - part.length) * 3 + 1)}
            {piecesOf(part, LETTERS).map(({ text, look }, i) => <span key={i} className={look}>{text}</span>)}{'\n'}
          </span>
        );
      })}
    </pre>
  );
}

// memory at an address, as the program finds it.
export function MappedView({ instance, start, close, showFile, bookmark }: {
  instance: RizinInstance;
  start: string;
  close: () => void;
  bookmark: (address: string) => ReactNode;
  showFile: (offset: number) => void;
}) {
  const [trail, setTrail] = useState([start]);
  const address = trail[trail.length - 1];
  const [input, setInput] = useState('');
  const [size, setSize] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const columns = useMedia(SMALL) ? 8 : 16;
  const { value: page, error } = useEngineData(instance, address, 0, engine => engine.mappedPage(address));
  const go = (next: string | null | undefined) => {
    if (next && next !== address) setTrail(last => [...last.slice(1 - KEPT), next]);
  };
  const offset = page?.fileOffset ? Number(page.fileOffset) : null;
  const length = size.trim() ? parseLocation(size) : page?.bytes.length;
  const origin = page && offset !== null && offset >= instance.imageSize ? 'the file ends before this address' : page && Object.entries(origins).find(([prefix]) => page.map.name.startsWith(prefix))?.[1];
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogPanel width="lg" title="Mapped bytes" text={<>Virtual address <span translate="no" className="font-mono text-ink">{address}</span>. Moving around here does not move the workspace.</>}
        focusFirst={field} className="grid content-start gap-3">
        <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
          event.preventDefault();
          const target = address64(input.trim());
          if (!target) return void field.current!.reportValidity();
          setInput('');
          go(target);
        }}>
          <Button type="button" variant="outline" size="sm" disabled={trail.length === 1} onClick={() => setTrail(last => last.slice(0, -1))}><ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" />Back</Button>
          <Input ref={field} aria-label="Mapped virtual address" className="sm w-40 font-mono" placeholder={address} value={input} required autoComplete="off" autoCapitalize="none" spellCheck={false}
            onChange={({ target }) => {
              target.setCustomValidity(address64(target.value.trim()) ? '' : 'Use an unsigned 64-bit address.');
              setInput(target.value);
            }} />
          <Button type="submit" size="sm">Go</Button>
          {bookmark(address)}
          <span className="ml-auto flex gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={!page?.previous} onClick={() => go(page?.previous)}>Previous bytes</Button>
            <Button type="button" variant="ghost" size="sm" disabled={!page?.next} onClick={() => go(page?.next)}>Next bytes</Button>
          </span>
        </form>
        {error ? <p role="alert">{error}</p> : !page ? <p className="late text-ink-2">Reading…</p> : (
          <div className="grid min-w-0 gap-3">
            <Dump address={address} bytes={page.bytes} columns={columns} />
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [&>dd]:min-w-0 [&>dd]:font-mono [&>dd]:text-xs [&>dd]:leading-5 [&>dd]:[overflow-wrap:anywhere] [&>dt]:text-ink-2">
              <dt>Mapping</dt><dd>{page.map.name} <span className="text-ink-2">{page.map.perm}</span></dd>
              <dt>Range</dt><dd>{page.map.from} to {page.map.to} <span className="font-sans text-ink-2">(exclusive)</span></dd>
              {origin && <><dt>Contents</dt><dd className="!font-sans">{origin}</dd></>}
            </dl>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {offset !== null && Number.isSafeInteger(offset) && offset < instance.imageSize
                && <Button variant="outline" size="sm" onClick={() => showFile(offset)}>File offset {page.fileOffset}</Button>}
              <label className="flex items-center gap-2">Bytes from here
                <Input className="sm !w-24 font-mono" placeholder={String(page.bytes.length)} value={size} inputMode="numeric" onChange={({ target }) => setSize(target.value)} />
              </label>
              {length && length <= MOST_BYTES
                ? <CopyRange length={length} name={'memory-' + address.slice(2)} read={() => instance.readMemory(address, length)} />
                : <span role="alert" className="text-danger">Enter 1 to {MOST_BYTES.toLocaleString('en-US')} bytes.</span>}
            </div>
            {page.instructions.length > 0 && (
              <section aria-label="Instructions" translate="no" className="code grid grid-cols-[auto_auto_1fr_auto] items-center gap-x-4 overflow-x-auto border-t border-rule pt-2">
                {page.instructions.map(({ address: at, bytes, text, jump }) => (
                  <div key={at} className="contents">
                    <span className="text-ink-2">{at}</span><span className="text-ink-3">{bytes}</span><span>{text}</span>
                    {jump ? <Button variant="link" size="sm" onClick={() => go(jump)}>Go to {jump}</Button> : <span />}
                  </div>
                ))}
              </section>
            )}
          </div>
        )}
      </DialogPanel>
    </Dialog>
  );
}
