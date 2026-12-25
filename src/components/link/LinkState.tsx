import { duration } from '@/components/shell/chip';
import { StatusButton } from '@/components/shell/StatusLine';
import { StatusRow } from '@/components/shell/StatusRow';
import { Button } from '@/components/ui';
import { endLink, useLinks, type LinkCall } from '@/lib/link/links';
import { visibleText } from '@/lib/visibleText';

const words = ({ name, state, time }: LinkCall) =>
  `${visibleText(name)} ${state === 'done' ? duration(time!) : { asks: 'waits for you', running: 'runs', failed: 'failed', refused: 'refused', stopped: 'stopped' }[state]}`;

// who works on this tab, with the last call.
export function LinkState({ tab, open, row }: { tab: string; open: () => void; row?: boolean }) {
  const link = useLinks(all => all[tab]);
  if (!link || link.state === 'opening') return null;
  const ended = link.state === 'ended';
  const client = visibleText(link.client?.name ?? 'AI client'), last = link.calls[link.calls.length - 1];
  const call = last ? words(last) : 'no call yet';
  if (row) return (
    <StatusRow name="AI client">
      <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{ended ? `The link has ended. ${link.reason}` : `${client}, ${call}`}</p>
      <Button variant="outline" size="sm" onClick={open}>Show</Button>
      {!ended && <Button variant="outline" size="sm" onClick={() => endLink(tab)}>End link</Button>}
    </StatusRow>
  );
  if (ended) return <StatusButton title={link.reason} onClick={open}>link ended</StatusButton>;
  return <>
    <StatusButton title={`${client} works on this tab`} onClick={open} className="gap-3">
      <span className="max-w-[16ch] truncate text-ink">{client}</span>
      <span className="max-w-[36ch] truncate max-xl:hidden">{call}</span>
    </StatusButton>
    <StatusButton title={`${client} can no longer use this tab`} onClick={() => endLink(tab)}>End link</StatusButton>
  </>;
}
