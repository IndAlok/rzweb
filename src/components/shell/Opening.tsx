import { Check } from 'lucide-react';
import { OfflineRecoveryLink } from '@/components/OfflineRecoveryLink';
import { Busy, Button, Progress } from '@/components/ui';
import { NoticePlace } from '@/components/ui/Notices';
import { takeFocus } from '@/lib/panes';
import type { LoadedBytes } from '@/lib/rizin/rizinProtocol';
import { cn } from '@/lib/utils';
import { formatSize } from '@/lib/utils/format';
import { ENGINE_BASE } from '@/lib/utils/version';
import type { LoadPhase } from '@/stores/rizinStore';
import { projectName } from '../../../mcp/src/names';
import { Mark } from './Mark';

const STAGES = ['Downloading Rizin', 'Initializing Rizin', 'Opening the file'];
const WORKBENCH = 'Loading the workbench';
const HOST = new URL(ENGINE_BASE, location.href);
const PLACES: Partial<Record<LoadPhase, number>> = { processing: 1, opening: 2 };

interface Load {
  size?: number;
  phase: LoadPhase;
  loaded?: LoadedBytes;
}

function Stages({ size, phase, loaded }: Load) {
  const now = PLACES[phase] ?? 0;
  const { received = 0, total } = loaded ?? {};
  const stages = phase === 'idle' ? [WORKBENCH, ...STAGES.slice(1)] : STAGES;
  const amounts = [now ? '' : [received && formatSize(received), total && formatSize(total)].filter(Boolean).join(' of '), '', size ? formatSize(size) : ''];
  return (
    <>
      <p aria-live="polite" aria-atomic="true" className="sr-only">{stages[now]}</p>
      <ol className="border-t border-rule">
        {stages.map((stage, i) => (
          <li key={i} aria-current={i === now ? 'step' : undefined} className={cn('relative border-b border-rule py-2', i > now && 'text-ink-3')}>
            <div className="flex items-center gap-2.5">
              <span className="grid w-[22px] shrink-0 place-items-center">{i < now ? <Check size={14} strokeWidth={2} aria-label="Done" /> : i === now && <Busy />}</span>
              <span className="min-w-0 flex-1">{stage}</span>
              <span className="font-mono text-xs text-ink-2">{amounts[i]}</span>
            </div>
            {!i && !now && <Progress value={received} max={total} label="Loading" className="absolute inset-x-0 -bottom-[2px] h-[3px]" />}
          </li>
        ))}
      </ol>
    </>
  );
}

// the first file of a page, while the engine loads. it stands where the start page has its open part.
export function FirstLoad({ name = '', cancel, ...load }: Load & { name?: string; cancel?: () => void }) {
  return (
    <div className="app-height flex flex-col bg-sheet text-ink">
      <div className="flex h-9 shrink-0 items-center border-b border-rule bg-chrome pointer-coarse:h-12 max-sm:h-12">
        <span role="img" aria-label="RzWeb" className="grid w-11 place-items-center"><Mark /></span>
      </div>
      <main className="flex min-h-0 flex-1 md:grid md:grid-cols-[minmax(420px,476px)_minmax(0,1fr)]">
        <div className="grid w-full grid-cols-1 content-start gap-4 overflow-y-auto border-rule bg-chrome p-7 md:border-r max-sm:p-4">
          <h1 ref={takeFocus} tabIndex={-1} className="text-2xl font-semibold outline-none [overflow-wrap:anywhere]">Opening <span translate="no">{projectName(name).slice(0, 120)}</span></h1>
          <Stages {...load} />
          <p className="max-w-[46ch] text-ink-2">The analysis starts when the page is open, and you can look around while it runs.</p>
          {cancel && <Button variant="outline" className="justify-self-start" onClick={cancel}>Cancel opening</Button>}
        </div>
      </main>
      <NoticePlace className="safe-bottom" />
    </div>
  );
}

export function OpenFailed({ name = '', problem, phase, temporary, retry, openAnotherWay, history, startAgain, close }: {
  name?: string; problem: string; phase: LoadPhase; temporary: boolean;
  retry: () => void; openAnotherWay: () => void; history: () => void; startAgain: () => void; close: () => void;
}) {
  const engine = phase === 'initializing' || phase === 'downloading';
  return (
    <div role="alert" className="absolute inset-0 z-20 overflow-y-auto bg-sheet p-7 max-sm:p-4">
      <div className="grid max-w-xl gap-4">
        <h2 className="text-2xl font-semibold [overflow-wrap:anywhere]">Could not open <span translate="no">{projectName(name).slice(0, 120)}</span></h2>
        <p className="text-danger [overflow-wrap:anywhere]">{problem}</p>
        <p className="text-ink-2">
          {engine ? HOST.origin === location.origin ? 'The engine comes from this site. Check the connection, then retry.' : <>
            The engine comes from <a href={HOST.href + '/manifest.json'} target="_blank" rel="noopener" translate="no" className="underline underline-offset-2">{HOST.host}</a>. Open that address to see whether this browser reaches it, then retry. An old system may not trust its certificate. Firefox brings its own.</>
            : temporary ? 'Retry, or choose another processor or base address.'
              : 'Retry, or continue from an older revision or the original file in a separate project.'}
          {' '}The file {temporary ? 'stays in this tab.' : 'is still in the library.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button ref={takeFocus} onClick={retry}>Retry opening</Button>
          <Button variant="outline" onClick={openAnotherWay}>Open in another way</Button>
          {!temporary && <>
            <Button variant="outline" onClick={history}>Project history</Button>
            <Button variant="outline" onClick={startAgain}>Start again from the original</Button>
          </>}
          <Button variant="outline" onClick={close}>Close tab</Button>
        </div>
        <OfflineRecoveryLink />
      </div>
    </div>
  );
}

// another file of the same page, over the view that it opens in.
export function OpeningNext(load: Load) {
  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-sheet p-7 max-sm:p-4">
      <div className="grid max-w-[420px] gap-3">
        <p>Opening this binary…</p>
        <Stages {...load} />
      </div>
    </div>
  );
}
