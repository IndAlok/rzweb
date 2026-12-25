import { Button } from './Button';

// why the rows below are missing or old, and the way to read them again.
export function ReportProblem({ message, busy, onReload }: { message?: string; busy?: boolean; onReload?: () => void }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-chrome px-2 py-1">
      <p role="status">{message}</p>
      {onReload && <Button variant="outline" size="sm" disabled={busy} onClick={onReload}>Reload</Button>}
    </div>
  );
}
