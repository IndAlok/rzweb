import { useEffect, useState } from 'react';
import { problemReport } from '@/lib/problemReport';
import { downloadBytes } from '@/lib/utils/download';
import { Button } from './Button';
import { Dialog, DialogPanel } from './Dialog';
import { Check } from './Field';

function useReport() {
  const [details, setDetails] = useState(false);
  const [text, setText] = useState('');
  useEffect(() => {
    let current = true;
    void problemReport(details).then(report => { if (current) setText(JSON.stringify(report, null, 2)); });
    return () => { current = false; };
  }, [details]);
  return {
    content: (
      <div className="space-y-2 text-left">
        <p className="text-ink-2">
          Versions, limits and the last failures in this window, for a bug report. Nothing is sent. This is the whole text:
        </p>
        <pre tabIndex={0} aria-label="Problem report"
          className="max-h-48 overflow-auto rounded border border-edge bg-sheet p-2 font-mono text-xs">{text}</pre>
        <Check label="Include the file name, the address and the failure messages" checked={details} onChange={event => setDetails(event.target.checked)} />
      </div>
    ),
    save: { disabled: !text, onClick: () => downloadBytes(new TextEncoder().encode(text), 'rzweb-report.json') },
  };
}

export function ProblemReport() {
  const { content, save } = useReport();
  return <div className="space-y-2 text-left">{content}<Button size="sm" variant="outline" {...save}>Save report</Button></div>;
}

export function ProblemDialog({ close }: { close: () => void }) {
  const { content, save } = useReport();
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogPanel title="Report a problem" actions={<Button {...save}>Save report</Button>}>{content}</DialogPanel>
    </Dialog>
  );
}
