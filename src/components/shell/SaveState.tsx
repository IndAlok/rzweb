import * as Popover from '@radix-ui/react-popover';
import { memo, useState } from 'react';
import { Button } from '@/components/ui';
import { StatusRow } from './StatusRow';

interface Step {
  label: string;
  run: () => void;
  blocked?: string;
}

interface SaveStateProps {
  // what the status line says.
  text: string;
  pending: boolean;
  // a line for each part of the project, such as "Bytes: as in the original file".
  changes: string;
  // what can be done about a part, by its name.
  steps: Record<string, Step>;
  history?: () => void;
  // shows the parts at once, in a list of states that closes with the next step.
  leaveList?: () => void;
}

const waiting = 'Project changes pending';

// whether the project is saved. opens the state of the bytes, the analysis and the project.
export const SaveState = memo(function SaveState({ text, pending, changes, steps, history, leaveList }: SaveStateProps) {
  const [open, setOpen] = useState(false);
  const rows = changes ? changes.split('\n').map(line => line.split(/: (.*)/)) : [];
  const leave = (run: () => void) => () => {
    setOpen(false);
    leaveList?.();
    run();
  };
  const stepOf = (part: string) => {
    const step = steps[part];
    return step && <Button variant="outline" size="sm" disabled={step.blocked !== undefined} title={step.blocked} onClick={leave(step.run)}>{step.label}</Button>;
  };
  if (leaveList) return (
    <section aria-label="Project state" className="border-b border-rule">
      {rows.map(([part, state]) => <StatusRow key={part} name={part}><p className="min-w-0 flex-1">{state}</p>{stepOf(part)}</StatusRow>)}
      {history && <StatusRow name="Snapshots"><span className="flex-1" /><Button variant="outline" size="sm" onClick={leave(history)}>Project history</Button></StatusRow>}
    </section>
  );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger disabled={!rows.length} title={'Project state\n' + changes}
        className="flex h-full w-[26ch] shrink-0 items-center border-l border-rule px-3 enabled:hover:bg-line enabled:hover:text-ink aria-expanded:bg-line focus-visible:-outline-offset-2">
        {pending ? waiting : text}
      </Popover.Trigger>
      <span aria-live="polite" aria-atomic="true" className="sr-only">{pending && waiting}</span>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={4} collisionPadding={8} aria-label="Project state"
          className="z-50 max-w-[calc(100vw-16px)] rounded-lg border border-edge bg-raised p-3 text-ink shadow-md outline-none">
          <table>
            <tbody>
              {rows.map(([part, state]) => (
                <tr key={part}>
                  <th scope="row" className="py-1 pr-4 text-left font-normal text-ink-2">{part}</th>
                  <td className="py-1 pr-6">{state}</td>
                  <td className="py-1 text-right">{stepOf(part)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {history && <Button variant="ghost" size="sm" className="-ml-2 mt-1" onClick={leave(history)}>Project history</Button>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
});
