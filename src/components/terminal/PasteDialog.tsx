import { Fragment } from 'react';
import { Button, Dialog, DialogPanel } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';

interface PasteDialogProps {
  commands: string[];
  run: () => void;
  insert: () => void;
  openScript: () => void;
  close: () => void;
}

export function PasteDialog({ commands, run, insert, openScript, close }: PasteDialogProps) {
  const closeAnd = (action: () => void) => () => {
    close();
    action();
  };
  return (
    <Dialog open onOpenChange={close}>
      <DialogPanel title={`Paste ${commands.length} commands`}
        text="Nothing has run yet. They run one after the other, and the first that fails ends the rest."
        actions={<>
          <Button variant="outline" onClick={closeAnd(openScript)}>Open in Scripts</Button>
          <Button variant="outline" onClick={closeAnd(insert)}>Insert as one line</Button>
          <Button onClick={closeAnd(run)}>Run {commands.length} commands</Button>
        </>}>
        <pre tabIndex={0} dir="ltr" translate="no" role="region" aria-label="Pasted commands" className="mono whitespace-pre-wrap leading-normal [overflow-wrap:anywhere]">
          {commands.map((command, i) => <Fragment key={i}>{i > 0 && '\n'}<span className="[unicode-bidi:isolate]"><VisibleText text={command} /></span></Fragment>)}
        </pre>
      </DialogPanel>
    </Dialog>
  );
}
