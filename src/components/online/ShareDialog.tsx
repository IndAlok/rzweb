import { useEffect, useRef, useState } from 'react';
import { Button, Check, Dialog, DialogPanel, Input } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import { noteShown } from '@/lib/failures';
import { copyText } from '@/lib/copy';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { onlineServer } from '@/lib/server/client';
import { shareDays, shareProject } from '@/lib/server/sharing';
import { useOnlineStore } from '@/stores/onlineStore';
import { projectName } from '../../../mcp/src/names';

export function ShareDialog({ instance, name, close }: { instance: RizinInstance; name: string; close: () => void }) {
  const [days, setDays] = useState<typeof shareDays[number]>(7);
  const [made, setMade] = useState<{ link: string; until: string; kept: boolean } | null>(null);
  const [problem, setProblem] = useState('');
  const [stop, setStop] = useState<AbortController | null>(null);
  const copy = useRef<HTMLButtonElement>(null);
  const make = useRef<HTMLButtonElement>(null);
  const title = projectName(name);
  useEffect(() => { if (made) copy.current?.focus(); }, [made]);

  const run = async () => {
    if (stop) return;
    const sending = new AbortController();
    setStop(sending);
    setProblem('');
    try {
      const { link, made } = await shareProject(instance, title, days, location.origin + import.meta.env.BASE_URL, sending.signal);
      let kept = true;
      try {
        useOnlineStore.getState().addLink(made);
      } catch {
        kept = false;
      }
      setMade({ link, until: made.until, kept });
    } catch (error) {
      if (!sending.signal.aborted) {
        noteShown('share', error);
        setProblem(reasonOf(error));
      }
    } finally {
      setStop(null);
    }
  };
  const leave = () => {
    stop?.abort();
    close();
  };

  if (made) return (
    <Dialog open onOpenChange={close}>
      <DialogPanel width="sm" title="The link is ready" text={`It works until ${new Date(made.until).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}. Everyone who has the whole link can open the project with it.`}
        actions={<><Button variant="outline" onClick={close}>Close</Button><Button ref={copy} onClick={() => void copyText(made.link, 'the link')}>Copy link</Button></>}>
        <Input readOnly aria-label="Link" className="font-mono" value={made.link} onFocus={event => event.target.select()} />
        <p className="mt-2 max-w-prose text-ink-2">{made.kept ? 'To delete it earlier, open Settings, Online server, in this browser.'
          : 'This browser could not remember the link, so it cannot be deleted earlier.'}</p>
      </DialogPanel>
    </Dialog>
  );
  return (
    <Dialog open onOpenChange={leave}>
      <DialogPanel title={<>Share a link to <span translate="no"><VisibleText text={title} /></span></>} focusFirst={make} submit={() => void run()}
        text="Whoever opens it gets the names, comments, types, bookmarks, notes and the analysis. The program is not sent: they need the same file."
        actions={<><Button type="button" variant="outline" onClick={leave}>Cancel</Button><Button ref={make} type="submit" loading={!!stop}>Make link</Button></>}>
        <div className="grid grid-cols-1 gap-4">
          <fieldset disabled={!!stop}>
            <legend>The link ends after</legend>
            {shareDays.map(count => <Check key={count} type="radio" name="days" checked={days === count} onChange={() => setDays(count)} label={count === 1 ? '1 day' : count + ' days'} />)}
          </fieldset>
          <p className="max-w-prose text-ink-2">The project is encrypted in this browser and stored on {new URL(onlineServer()!).host} until the link ends. The key is only in the link, so the server cannot read the project. You can delete the link at any time in Settings under Online server.</p>
          {problem && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{problem}</p>}
        </div>
      </DialogPanel>
    </Dialog>
  );
}
