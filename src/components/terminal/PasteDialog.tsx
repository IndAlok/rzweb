import { Button, Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui';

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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Paste {commands.length} commands</DialogTitle>
          <DialogDescription>Nothing has run yet. They run one after the other, and the first that fails ends the rest.</DialogDescription>
        </DialogHeader>
        <pre tabIndex={0} role="region" aria-label="Pasted commands"
          className="max-h-[40vh] overflow-auto rounded border bg-muted/30 p-3 font-mono text-xs">{commands.join('\n')}</pre>
        <DialogFooter className="gap-2 sm:space-x-0">
          <Button variant="outline" onClick={closeAnd(openScript)}>Open in Scripts</Button>
          <Button variant="outline" onClick={closeAnd(insert)}>Insert as one line</Button>
          <Button onClick={closeAnd(run)}>Run {commands.length} commands</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
