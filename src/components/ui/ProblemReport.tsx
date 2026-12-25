import { useEffect, useState } from 'react';
import { problemReport } from '@/lib/problemReport';
import { downloadBytes } from '@/lib/utils/download';
import { Button } from './Button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './Dialog';

export function ProblemReport() {
  const [details, setDetails] = useState(false);
  const [text, setText] = useState('');
  useEffect(() => {
    let current = true;
    void problemReport(details).then(report => { if (current) setText(JSON.stringify(report, null, 2)); });
    return () => { current = false; };
  }, [details]);
  return (
    <div className="space-y-2 text-left">
      <p className="text-ink-2">
        Versions, limits and the last failures in this window, for a bug report. Nothing is sent. This is the whole text:
      </p>
      <pre tabIndex={0} aria-label="Problem report"
        className="max-h-48 overflow-auto rounded border border-edge bg-sheet p-2 font-mono text-xs">{text}</pre>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={details} onChange={event => setDetails(event.target.checked)} />
        Include the file name, the address and the failure messages
      </label>
      <Button size="sm" variant="outline" disabled={!text}
        onClick={() => downloadBytes(new TextEncoder().encode(text), 'rzweb-report.json')}>Save report</Button>
    </div>
  );
}

export function ProblemDialog({ close }: { close: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Report a problem</DialogTitle></DialogHeader>
        <ProblemReport />
      </DialogContent>
    </Dialog>
  );
}
