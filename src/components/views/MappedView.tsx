import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui';
import { address64, type MappedPage } from '@/lib/rizin/mappedPage';
import { parseLocation } from '@/lib/rizin/navigation';
import type { RizinInstance } from '@/lib/rizin';
import { CopyRange } from './CopyRange';

// one read of memory ends there.
const MOST_BYTES = 1 << 20;

export function MappedView({
  instance,
  start,
  close,
  showFile,
  bookmark,
}: {
  instance: RizinInstance;
  start: string;
  close: () => void;
  bookmark: (address: string) => React.ReactNode;
  showFile: (offset: number) => void;
}) {
  const [trail, setTrail] = useState([start]);
  const [input, setInput] = useState('');
  const [page, setPage] = useState<MappedPage>();
  const [error, setError] = useState('');
  const [size, setSize] = useState('');
  const address = trail[trail.length - 1];
  const go = (value: string | null) => {
    if (!value || value === address) return;
    setTrail((previous) => [...previous.slice(-127), value]);
  };
  useEffect(() => {
    let active = true;
    setPage(undefined);
    setError('');
    void instance
      .mappedPage(address)
      .then((result) => {
        if (active) setPage(result);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, [address, instance]);
  const offset = page?.fileOffset ? Number(page.fileOffset) : null;
  const length = size.trim() ? parseLocation(size) : page?.bytes.length;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[88vh] overflow-auto sm:max-w-3xl">
        <DialogTitle>Mapped bytes</DialogTitle>
        <DialogDescription>
          Virtual address {address}. Reads stay inside one mapping and leave the workspace seek unchanged.
        </DialogDescription>
        <form
          className="flex flex-wrap gap-3 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            const target = address64(input.trim());
            if (target) {
              setInput('');
              go(target);
            } else e.currentTarget.querySelector('input')?.reportValidity();
          }}
        >
          <button
            type="button"
            className="disabled:opacity-40"
            disabled={trail.length === 1}
            onClick={() => setTrail((previous) => previous.slice(0, -1))}
          >
            Back
          </button>
          <input
            aria-label="Mapped virtual address"
            className="rounded border bg-background p-1 font-mono"
            placeholder={address}
            value={input}
            required
            onChange={(e) => {
              e.target.setCustomValidity(
                address64(e.target.value.trim()) ? '' : 'Use an unsigned 64-bit address.',
              );
              setInput(e.target.value);
            }}
          />
          <button className="text-primary">Go</button>
          {bookmark(address)}
          <button
            type="button"
            className="disabled:opacity-40"
            disabled={!page?.previous}
            onClick={() => go(page?.previous ?? null)}
          >
            Previous bytes
          </button>
          <button
            type="button"
            className="disabled:opacity-40"
            disabled={!page?.next}
            onClick={() => go(page?.next ?? null)}
          >
            Next bytes
          </button>
        </form>
        {error ? (
          <p role="alert">{error}</p>
        ) : !page || page.address !== address ? (
          <p>Reading…</p>
        ) : (
          <div className="min-w-0 space-y-3 font-mono text-xs">
            <div>
              {page.map.name} · {page.map.perm} · {page.map.from} to {page.map.to} (exclusive)
              {page.map.name.startsWith('mmap.') && ' · zero-filled, not stored in the file'}
              {page.map.name.startsWith('vmap.') && ' · made by the loader, can differ from the file'}
            </div>
            {offset !== null && Number.isSafeInteger(offset) && offset < instance.imageSize && (
              <button className="text-primary" onClick={() => showFile(offset)}>
                File offset {page.fileOffset}
              </button>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <label>Bytes from here{' '}
                <input className="w-24 rounded border bg-background p-1" placeholder={String(page.bytes.length)} value={size}
                  onChange={(e) => setSize(e.target.value)} />
              </label>
              {length && length <= MOST_BYTES
                ? <CopyRange length={length} name={'memory-' + address.slice(2)} read={async () => instance.readMemory(address, length)} />
                : <span role="alert">Enter 1 to {MOST_BYTES.toLocaleString()} bytes.</span>}
            </div>
            <pre aria-label="Mapped byte values" className="overflow-auto rounded border p-2 leading-6">
              {Array.from({ length: Math.ceil(page.bytes.length / 16) }, (_, i) => {
                const row = page.bytes.slice(i * 16, i * 16 + 16);
                const label = (BigInt(address) + BigInt(i * 16)).toString(16).padStart(16, '0');
                const hex = Array.from(row, (b) => b.toString(16).padStart(2, '0')).join(' ');
                const text = Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(
                  '',
                );
                return label + '  ' + hex.padEnd(47) + '  ' + text;
              }).join('\n')}
            </pre>
            {page.instructions.map((op) => (
              <div key={op.address} className="flex flex-wrap gap-3">
                <span className="text-muted-foreground">{op.address}</span>
                <span>{op.bytes}</span>
                <span>{op.text}</span>
                {op.jump && (
                  <button className="text-primary" onClick={() => go(op.jump)}>
                    Go to {op.jump}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
