import type { ReactNode } from 'react';

// what it is at the left, what to do about it at the right.
export function SettingRow({ id, label, hint, children }: { id?: string; label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 border-t border-rule py-2.5">
      <div className="min-w-0">
        {id ? <label htmlFor={id}>{label}</label> : <p>{label}</p>}
        {hint && <p id={id && id + '-hint'} className="max-w-prose text-xs text-ink-2 [overflow-wrap:anywhere]">{hint}</p>}
      </div>
      {children}
    </div>
  );
}
