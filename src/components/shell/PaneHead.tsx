import { ArrowLeft, ArrowRight, Ellipsis, X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { Button, MenuButton, type MenuEntry } from '@/components/ui';
import { useCrowded } from '@/hooks';

interface PaneHeadProps {
  title: string;
  // the history of a pane that keeps its own place.
  steps?: { back: boolean; forward: boolean; go: (by: -1 | 1) => void };
  place?: ReactNode;
  // what the pane follows, and the button that changes it.
  link?: { label: string; change: () => void };
  close: () => void;
  closeLabel: string;
  children?: ReactNode;
}

const icon = { size: 14, strokeWidth: 1.5, 'aria-hidden': true } as const;

export function PaneHead({ title, steps, place, link, close, closeLabel, children }: PaneHeadProps) {
  const box = useRef<HTMLDivElement>(null);
  const narrow = useCrowded(box, [title, !!steps, link?.label].join());
  const rest = (): MenuEntry[] => [
    ...steps ? [
      { label: 'Back in this pane', run: () => steps.go(-1), blocked: steps.back ? undefined : 'This is the first place.' },
      { label: 'Forward in this pane', run: () => steps.go(1), blocked: steps.forward ? undefined : 'This is the last place.' },
    ] : [],
    ...link ? [{ label: link.label, run: link.change }] : [],
  ];

  return (
    <div ref={box} className="flex h-8 shrink-0 items-center gap-1 overflow-hidden border-b border-rule bg-chrome pl-3 pr-1 pointer-coarse:box-content pointer-coarse:h-11">
      <h2 className={narrow ? 'min-w-0 truncate font-semibold' : 'mr-2 shrink-0 whitespace-nowrap font-semibold'}>{title}</h2>
      {steps && !narrow && <>
        <Button variant="ghost" size="icon-sm" title="Back in this pane" disabled={!steps.back} onClick={() => steps.go(-1)}><ArrowLeft {...icon} /></Button>
        <Button variant="ghost" size="icon-sm" title="Forward in this pane" disabled={!steps.forward} onClick={() => steps.go(1)}><ArrowRight {...icon} /></Button>
      </>}
      {place && !narrow && <div className="min-w-0 truncate px-1 font-mono text-xs text-ink-2">{place}</div>}
      <span className="ml-auto" />
      {link && !narrow && <Button variant="ghost" size="sm" className="px-2 text-ink-2" onClick={link.change}>{link.label}</Button>}
      {narrow && (steps || link) && (
        <MenuButton label={'More for ' + title} entries={rest}>
          {props => <Button variant="ghost" size="icon-sm" title="More for this pane" {...props}><Ellipsis {...icon} /></Button>}
        </MenuButton>
      )}
      {children}
      <Button variant="ghost" size="icon-sm" aria-label={closeLabel} title={closeLabel} onClick={close}><X {...icon} /></Button>
    </div>
  );
}
