import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ToolRow } from '@/components/assistant/ToolRow';
import { SOURCE } from '@/components/home/homeMenus';
import { Button, Check, Dialog, DialogPanel, Field, Input } from '@/components/ui';
import { noteShown } from '@/lib/failures';
import type { Tools } from '@/lib/assistant/talks';
import { copyText } from '@/lib/copy';
import { answered, useInvite } from '@/lib/link/invite';
import { allow, endLink, forget, startLink, useLinks, type Link } from '@/lib/link/links';
import { relayAddress } from '@/lib/link/wires';
import { toast } from '@/lib/toast';
import { visibleText } from '@/lib/visibleText';
import { readLink, type Invite } from '../../../mcp/src/tabLink';
import { LinkQuestions } from './LinkQuestions';

interface Props {
  tab: string;
  name: string;
  program: Tools;
  close: () => void;
}

const Name = ({ children }: { children: string }) => <span translate="no">{visibleText(children)}</span>;

const Calls = ({ link: { calls } }: { link: Link }) => calls.length ? (
  <section aria-label="Calls">
    <h3 className="font-semibold">Calls</h3>
    <p className="mb-1 text-xs text-ink-2">The newest one comes first. Changes stand in the project history as well.</p>
    {[...calls].reverse().map(({ id, name, args, state, time, text }) =>
      <ToolRow key={id} name={name} args={args} text={JSON.stringify(args, null, 2)} state={state} time={time} result={text} to="the client" />)}
  </section>
) : <p className="text-ink-2">No call yet.</p>;

function Begin({ close }: { close: () => void }) {
  const [text, setText] = useState(''), [problem, setProblem] = useState('');
  const command = `node /path/to/rzweb/mcp/dist/index.js --tab ${location.origin}${import.meta.env.BASE_URL}`;
  const next = () => {
    const invite = readLink(text);
    if (invite) useInvite.setState({ invite });
    else setProblem(text.trim() ? 'This is not a link from an AI client. Copy the whole link, to the end of the long code behind #link=.' : 'Paste the link first.');
  };
  return (
    <DialogPanel title="Link an AI client" submit={next}
      text="An AI client such as Claude Desktop or Cursor can use the tools of RzWeb on the file in this tab. The file stays in this browser."
      actions={<><Button type="button" variant="outline" onClick={close}>Cancel</Button><Button type="submit">Continue</Button></>}>
      <ol className="grid list-decimal grid-cols-1 gap-4 pl-5">
        <li>
          <p>Set up the RzWeb server in the AI client, with this command. The <a className="underline underline-offset-2" href={`${SOURCE}/blob/main/mcp/README.md`} target="_blank" rel="noreferrer">guide</a> says where it goes.</p>
          <div className="mt-1 flex gap-2">
            <Input readOnly aria-label="Command of the server" className="min-w-0 flex-1 font-mono" value={command} onFocus={event => event.target.select()} />
            <Button type="button" variant="outline" onClick={() => void copyText(command, 'the command')}>Copy</Button>
          </div>
        </li>
        <li>Ask the client something about this file. It answers with a link.</li>
        <li>
          <Field label="Paste the link here" problem={problem}>{props => <Input {...props} autoComplete="off" spellCheck={false} className="font-mono" value={text}
            onChange={event => { setText(event.target.value); setProblem(''); }} />}</Field>
        </li>
      </ol>
    </DialogPanel>
  );
}

function Answer({ tab, name, program, invite, close }: Props & { invite: Invite }) {
  const [problem, setProblem] = useState('');
  const [linking, setLinking] = useState<AbortController | null>(null);
  const running = useRef<AbortController>(undefined);
  // closing before the client answers drops the link.
  useEffect(() => () => {
    if (!running.current || useLinks.getState()[tab]?.state === 'open') return;
    running.current.abort();
    endLink(tab);
    forget(tab);
  }, [tab]);
  const start = async () => {
    if (linking) return;
    const control = running.current = new AbortController();
    setLinking(control);
    setProblem('');
    try {
      await startLink(tab, invite, program, control.signal);
      toast.success(`${visibleText(useLinks.getState()[tab]?.client?.name ?? 'The AI client')} is linked to this tab`);
      close();
    } catch (error) {
      if (control.signal.aborted) return;
      noteShown('link', error);
      setProblem(error instanceof Error ? error.message : String(error));
      setLinking(null);
    }
  };
  const relay = invite.way === 'far' && relayAddress();
  return (
    <DialogPanel title={<>Let an AI client work on <Name>{name}</Name>?</>} submit={() => void start()}
      text={invite.way === 'near' ? 'The link comes from an AI client on this computer.'
        : `The link comes from an AI client on another computer.${relay ? ` ${new URL(relay).host} passes the messages along and cannot read them.` : ''}`}
      actions={<><Button type="button" variant="outline" onClick={close}>Refuse</Button><Button type="submit" loading={!!linking}>{problem ? 'Try again' : 'Link'}</Button></>}>
      <div className="grid max-w-prose grid-cols-1 gap-3">
        <p>Go on only if you have started this client yourself.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>It can read everything in this project: code, strings, bytes, names and notes. What it reads goes to the AI service that it uses.</li>
          <li>Before each change and each Rizin command, this page asks you.</li>
          <li>The link ends when you end it or close the file, and after an hour without a call.</li>
        </ul>
        <p className="text-ink-2">To link another file, refuse, show that file and open the link again.</p>
        {problem && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{problem}</p>}
      </div>
    </DialogPanel>
  );
}

function Open({ tab, name, link, other, close }: Omit<Props, 'program'> & { link: Link; other: boolean }) {
  const { allowed, client } = link;
  return (
    <DialogPanel title={<><Name>{client?.name ?? 'An AI client'}</Name> works on <Name>{name}</Name></>} tall
      actions={<><Button variant="outline" onClick={() => endLink(tab)}>End link</Button><Button onClick={close}>Close</Button></>}>
      {other && <p role="alert" className="mb-4">Another link was opened for this tab, which works with one client at a time. End this link to answer the other one.</p>}
      <LinkQuestions tab={tab} />
      <div className="mb-4 grid gap-1">
        <Check label="Allow changes without a question" hint="Names, comments, types and bytes. For this link only." checked={allowed.changes} onChange={event => allow(tab, 'changes', event.target.checked)} />
        <Check label="Allow Rizin commands without a question" hint="A command can do everything that the terminal can. For this link only." checked={allowed.raw} onChange={event => allow(tab, 'raw', event.target.checked)} />
      </div>
      <Calls link={link} />
    </DialogPanel>
  );
}

export function LinkDialog({ close, ...props }: Props) {
  const { tab } = props;
  const link = useLinks(all => all[tab]), { invite } = useInvite();
  const leave = (): void => {
    answered();
    forget(tab);
    close();
  };
  let panel: ReactNode;
  if (link?.state === 'open') panel = <Open {...props} link={link} other={!!invite} close={leave} />;
  else if (invite) panel = <Answer key={invite.secret} {...props} invite={invite} close={leave} />;
  else if (link?.state === 'ended') panel = (
    <DialogPanel title="The link has ended" text={link.reason} actions={<><Button variant="outline" onClick={() => forget(tab)}>New link</Button><Button onClick={leave}>Close</Button></>}><Calls link={link} /></DialogPanel>
  );
  else panel = <Begin close={leave} />;
  return <Dialog open onOpenChange={leave}>{panel}</Dialog>;
}
