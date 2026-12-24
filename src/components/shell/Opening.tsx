import { OfflineRecoveryLink } from '@/components/OfflineRecoveryLink';
import { Button, Progress } from '@/components/ui';
import { Mark } from './Mark';

// the first file of a page, while the engine loads.
export function FirstLoad({ name, loading, message, progress, cancel }: {
  name?: string; loading: boolean; message: string; progress: number; cancel: () => void;
}) {
  return (
    <div className="app-height grid place-items-center overflow-y-auto bg-sheet p-6 text-ink">
      <main className="grid w-full max-w-md gap-4">
        <Mark size={51} />
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold">{loading ? 'Loading Rizin' : 'Opening binary'}</h1>
          {name && <p className="truncate font-mono text-xs text-ink-2" title={name}>{name}</p>}
        </div>
        <Progress value={progress} label="Loading" />
        <p role="status" className="min-h-5 text-ink-2">{message}</p>
        <p className="text-ink-2">The analysis starts when the page is open, and you can look around while it runs.</p>
        <Button variant="outline" className="justify-self-start" onClick={cancel}>Cancel opening</Button>
      </main>
    </div>
  );
}

export function OpenFailed({ name, problem, temporary, retry, history, startAgain, close }: {
  name?: string; problem: string; temporary: boolean; retry: () => void; history: () => void; startAgain: () => void; close: () => void;
}) {
  return (
    <div role="alert" className="absolute inset-0 z-10 overflow-y-auto bg-sheet p-6">
      <div className="mx-auto grid max-w-xl gap-3 pt-[8vh]">
        <h2 className="text-lg font-semibold [overflow-wrap:anywhere]">Could not open {name}</h2>
        <p className="[overflow-wrap:anywhere]">{problem}</p>
        {!temporary && <p className="text-ink-2">You can also continue from an older revision or the original file in a separate project.</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button onClick={retry}>Retry opening</Button>
          {!temporary && <>
            <Button variant="outline" onClick={history}>Context history</Button>
            <Button variant="outline" onClick={startAgain}>Start again from the original</Button>
          </>}
          <Button variant="outline" onClick={close}>Close tab</Button>
        </div>
        <OfflineRecoveryLink />
      </div>
    </div>
  );
}

// another file of the same page. the last view stays behind it.
export function OpeningNext({ progress }: { progress: number }) {
  return (
    <div className="absolute inset-0 z-10 bg-sheet/90 p-6">
      <div className="grid max-w-xs gap-3">
        <p role="status">Opening this binary…</p>
        <Progress value={progress} label="Opening" />
      </div>
    </div>
  );
}
