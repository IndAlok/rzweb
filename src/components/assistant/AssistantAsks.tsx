import { useRef } from 'react';
import { Button } from '@/components/ui';
import { useFocusBack } from '@/hooks';
import { useAsking } from '@/lib/assistant/asking';
import { visibleText } from '@/lib/visibleText';

function Waiting({ file, open }: { file?: string; open: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useFocusBack(box);
  return (
    <div ref={box} data-waits="" className="relative z-30 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-edge bg-raised px-3 py-2">
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">A proposal of the assistant waits for you{file && <> in <span translate="no">{visibleText(file)}</span></>}.</p>
      <Button size="sm" variant="outline" onClick={open}>Show</Button>
    </div>
  );
}

// a proposal in a tab whose assistant is not on screen.
export function AssistantAsks({ onScreen, current, nameOf, open }: { onScreen?: string | null; current: string | null; nameOf: (tab: string) => string; open: (tab: string) => void }) {
  const asking = useAsking();
  const first = Object.keys(asking).find(tab => asking[tab] && tab !== onScreen);
  return (
    <section aria-label={first && 'Proposal of the assistant'} aria-live="polite" data-pane={first ? '' : undefined} className="shrink-0">
      {first && <Waiting key={first} file={first === current ? undefined : nameOf(first)} open={() => open(first)} />}
    </section>
  );
}
