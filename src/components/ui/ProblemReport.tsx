import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { problemReport } from '@/lib/problemReport';
import { downloadBytes } from '@/lib/utils/download';
import { Button } from './Button';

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
      <p className="text-xs text-muted-foreground">
        Versions, limits and the last failures in this window, for a bug report. Nothing is sent. This is the whole text:
      </p>
      <pre tabIndex={0} aria-label="Problem report"
        className="max-h-48 overflow-auto rounded border border-border bg-background p-2 text-xs">{text}</pre>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={details} onChange={event => setDetails(event.target.checked)} />
        Include the file name, the address and the failure messages
      </label>
      <Button size="sm" variant="outline" disabled={!text}
        onClick={() => downloadBytes(new TextEncoder().encode(text), 'rzweb-report.json')}>
        <Download className="h-3.5 w-3.5" /> Save report
      </Button>
    </div>
  );
}
