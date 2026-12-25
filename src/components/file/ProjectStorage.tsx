import { Suspense, useState, type RefObject } from 'react';
import { lazyView } from '@/components/ui/lazyView';

const StorageReport = lazyView(() => import('./StorageReport').then(m => m.StorageReport));

// is measured each time it is opened.
export function ProjectStorage({ box, onChange }: { box?: RefObject<HTMLDetailsElement | null>; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <details ref={box} className="mt-8 border-t border-rule pt-3" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="w-fit cursor-pointer font-semibold pointer-coarse:py-3">Project storage</summary>
      {open && <Suspense fallback={<p className="late mt-2 text-ink-2">Measuring…</p>}><StorageReport onChange={onChange} /></Suspense>}
    </details>
  );
}
