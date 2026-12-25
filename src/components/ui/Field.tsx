import { useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

interface FieldProps {
  label: ReactNode;
  hint?: ReactNode;
  // what is wrong with the value. it stands below the control.
  problem?: ReactNode;
  className?: string;
  children: (props: { 'aria-describedby'?: string; 'aria-invalid'?: true }) => ReactNode;
}

// a label above its control.
export function Field({ label, hint, problem, className, children }: FieldProps) {
  const id = useId();
  const about = [hint && id + 'hint', problem && id + 'problem'].filter(Boolean).join(' ');
  return (
    <div className={cn('grid min-w-0 grid-cols-1 content-start gap-1', className)}>
      <label className="grid grid-cols-1 gap-1">
        <span className="[overflow-wrap:anywhere]">{label}</span>
        {children({ 'aria-describedby': about || undefined, 'aria-invalid': problem ? true : undefined })}
      </label>
      {hint && <p id={id + 'hint'} className="text-xs text-ink-2 [overflow-wrap:anywhere]">{hint}</p>}
      {problem && <p id={id + 'problem'} role="alert" className="text-xs text-danger [overflow-wrap:anywhere]">{problem}</p>}
    </div>
  );
}

interface CheckProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  type?: 'checkbox' | 'radio';
  label: ReactNode;
  hint?: ReactNode;
}

// a box or a round button with its words beside it.
export function Check({ type = 'checkbox', label, hint, className, ...props }: CheckProps) {
  const id = useId();
  return (
    <div className={cn('min-w-0', className)}>
      <label className={cn('flex items-start gap-2 py-0.5 pointer-coarse:py-3', props.disabled && 'text-ink-3')}>
        <input type={type} aria-describedby={hint ? id : undefined} className="mt-[3px] h-3.5 w-3.5 shrink-0 pointer-coarse:mt-0 pointer-coarse:h-5 pointer-coarse:w-5" {...props} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
      </label>
      {hint && <p id={id} className="pl-[22px] text-xs text-ink-2 pointer-coarse:pl-7">{hint}</p>}
    </div>
  );
}
