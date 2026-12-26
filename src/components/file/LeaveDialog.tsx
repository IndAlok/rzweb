import { useId } from 'react';
import { Button, Dialog, DialogPanel } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';

export interface UnsavedTab {
  id: string;
  name: string;
  reason: string;
  // what is left of its project.
  project?: { temporary: boolean; saved: boolean; savedAt?: number };
}

export interface LeaveQuestion {
  id: string;
  kind: 'close' | 'stop';
  tabs: UnsavedTab[];
  // it goes away by itself when the engine answers.
  waiting: boolean;
  answer: (leave: boolean) => void;
}

function clock(time: number) {
  const today = new Date(time).toDateString() === new Date().toDateString();
  return new Date(time).toLocaleString([], { dateStyle: today ? undefined : 'medium', timeStyle: 'short' });
}

function loss({ temporary, saved, savedAt }: NonNullable<UnsavedTab['project']>) {
  if (temporary) return 'It opens again from the original file, without your changes.';
  if (!saved) return 'Nothing has been saved yet, so only the original file is kept.';
  return `Changes since the last save${savedAt ? ' at ' + clock(savedAt) : ''} are lost.`;
}

export function LeaveDialog({ kind, tabs, waiting, answer }: LeaveQuestion) {
  const about = useId();
  const stop = kind === 'stop';
  const single = tabs.length === 1 ? tabs[0].name : '';
  return (
    <Dialog open onOpenChange={() => answer(false)}>
      <DialogPanel role="alertdialog" width="sm" aria-describedby={about} className="grid content-start gap-2 text-ink-2 [overflow-wrap:anywhere]"
        title={stop ? `Stop Rizin and reopen ${single}?` : `Close ${single || tabs.length + ' projects'} without saving?`}
        actions={<>
          <Button variant="outline" onClick={() => answer(false)}>{stop ? 'Keep waiting' : 'Keep open'}</Button>
          <Button variant="destructive" onClick={() => answer(true)}>{stop ? 'Stop and reopen' : 'Close without saving'}</Button>
        </>}>
        <div id={about} className="contents">
          {tabs.map(tab => (
            <p key={tab.id}>
              {!single && <strong className="block font-semibold text-ink"><VisibleText text={tab.name} /></strong>}{tab.reason} {tab.project && loss(tab.project)}
            </p>
          ))}
          {waiting && <p>{stop ? 'This closes by itself when Rizin finishes.' : 'This closes by itself when saving finishes.'}</p>}
        </div>
      </DialogPanel>
    </Dialog>
  );
}
