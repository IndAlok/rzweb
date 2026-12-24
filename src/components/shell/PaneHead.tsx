import { ArrowLeft, ArrowRight, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui';

interface PaneHeadProps {
  title: string;
  // the history of a pane that keeps its own place.
  steps?: { back: boolean; forward: boolean; go: (by: -1 | 1) => void };
  place?: string;
  // what the pane follows, and the button that changes it.
  link?: { label: string; change: () => void };
  close: () => void;
  closeLabel: string;
  children?: ReactNode;
}

export function PaneHead({ title, steps, place, link, close, closeLabel, children }: PaneHeadProps) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-1 border-b border-rule bg-chrome pl-3 pr-1 pointer-coarse:h-11">
      <h2 className="mr-2 font-semibold">{title}</h2>
      {steps && <>
        <Button variant="ghost" size="icon-sm" title="Back in this pane" disabled={!steps.back} onClick={() => steps.go(-1)}><ArrowLeft size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
        <Button variant="ghost" size="icon-sm" title="Forward in this pane" disabled={!steps.forward} onClick={() => steps.go(1)}><ArrowRight size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
      </>}
      {place && <span className="min-w-0 truncate px-1 font-mono text-xs text-ink-2">{place}</span>}
      <span className="ml-auto" />
      {link && <Button variant="ghost" size="sm" className="px-2 text-ink-2" onClick={link.change}>{link.label}</Button>}
      {children}
      <Button variant="ghost" size="icon-sm" aria-label={closeLabel} title={closeLabel} onClick={close}><X size={14} strokeWidth={1.5} aria-hidden="true" /></Button>
    </div>
  );
}
