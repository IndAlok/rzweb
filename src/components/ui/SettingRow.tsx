import type { ReactNode } from 'react';
import { Button } from './Button';

// back to the usual value, there while another one is set.
export function ResetSetting({ id, label, to, run }: { id: string; label: string; to: string; run: () => void }) {
  const text = `Reset ${label} to ${to}`;
  return (
    <Button size="sm" variant="ghost" aria-label={text} title={text} onClick={() => {
      document.getElementById(id)?.focus();
      run();
    }}>Reset</Button>
  );
}

// what it is at the left, what to do about it at the right.
export function SettingRow({ id, label, hint, reset, children }: { id?: string; label: string; hint?: ReactNode; reset?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-x-6 border-t border-rule py-2.5">
      <div className="min-w-0">
        {id ? <label htmlFor={id}>{label}</label> : <p>{label}</p>}
        {hint && <p id={id && id + '-hint'} className="max-w-prose text-xs text-ink-2 [overflow-wrap:anywhere]">{hint}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-start justify-end gap-2 max-sm:max-w-[60%] max-sm:shrink">{reset}{children}</div>
    </div>
  );
}
