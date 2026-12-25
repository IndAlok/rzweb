import { useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '@/components/ui';
import { CopyButton } from '@/components/ui/CopyButton';
import { SettingRow } from '@/components/ui/SettingRow';
import { confirmed } from '@/lib/ask';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { deleteAccount, deleteFile, serverFiles } from '@/lib/server/account';
import { onlineServer, serverState, type ServerState } from '@/lib/server/client';
import { endLink, type MadeLink } from '@/lib/server/sharing';
import { toast } from '@/lib/toast';
import { formatSize } from '@/lib/utils/format';
import { useOnlineStore } from '@/stores/onlineStore';
import { OnlineKey } from './OnlineKey';

type Files = Awaited<ReturnType<typeof serverFiles>>;
interface Known<T> {
  value?: T;
  problem?: string;
}

const day = (time: string) => new Date(time).toLocaleDateString([], { dateStyle: 'medium' });
const stateText = ({ sessions, session_limit: most, jobs_waiting: jobs, disk_full: full }: ServerState) =>
  (full ? 'It answers, but its disk is full. It takes no new files.' : sessions < most ? 'It answers.' : 'It answers, but all its places are taken.') + (jobs ? ` ${jobs} waiting for an analysis.` : '');

export function OnlineSettings() {
  const server = onlineServer()!;
  const { key, links } = useOnlineStore();
  const [state, setState] = useState<Known<ServerState>>({});
  const [files, setFiles] = useState<Known<Files>>({});
  const [busy, setBusy] = useState('');

  const look = useCallback((signal?: AbortSignal) => {
    const put = <T,>(set: (known: Known<T>) => void, answer: Promise<T>) =>
      answer.then(value => { if (!signal?.aborted) set({ value }); }, error => { if (!signal?.aborted) set({ problem: reasonOf(error) }); });
    return Promise.all([put(setState, serverState(signal)), key ? put(setFiles, serverFiles(key, signal)) : setFiles({})]);
  }, [key]);
  useEffect(() => {
    const stop = new AbortController();
    void look(stop.signal);
    return () => stop.abort();
  }, [look]);

  const change = async (from: HTMLElement, name: string, done: string, task: () => Promise<void>) => {
    const panel = from.closest<HTMLElement>('[role=tabpanel]');
    const row = from.closest('li');
    const near = row?.nextElementSibling ?? row?.previousElementSibling;
    setBusy(name);
    try {
      await task();
      toast.success(done);
    } catch (error) {
      toast.error(reasonOf(error));
    }
    await look();
    flushSync(() => setBusy(''));
    // the keyboard goes on with the next one, unless it went elsewhere in the meantime.
    const gone = !from.isConnected || from.matches(':disabled');
    if (gone && [from, document.body, panel?.closest('[role=dialog]')].includes(document.activeElement!)) (near?.isConnected ? near.querySelector('button') : panel)?.focus();
  };
  const removeFile = async (from: HTMLElement, name: string) => {
    if (await confirmed(`Delete ${name} on the online server?`, { accept: 'Delete', danger: true, text: 'Projects that were made from it there stay until you delete everything.' }))
      await change(from, name, 'Deleted ' + name, () => deleteFile(key!, name));
  };
  const removeAll = async (from: HTMLElement) => {
    if (await confirmed('Delete everything on the online server?', {
      accept: 'Delete everything', danger: true, text: 'This deletes the files and projects of this key and signs out every connected app. It cannot be undone. What is saved in this browser stays.',
    })) await change(from, 'all', 'Everything was deleted on the online server', () => deleteAccount(key!));
  };
  const removeLink = async (from: HTMLElement, link: MadeLink) => {
    if (await confirmed(`Delete the link to ${link.name}?`, { accept: 'Delete link', danger: true, text: 'Nobody can open it any more. Who opened it before keeps the project.' }))
      await change(from, link.id, 'Link deleted', async () => {
        await endLink(link);
        useOnlineStore.getState().dropLink(link.id);
      });
  };

  const list = files.value;
  const problem = (text?: string) => text && <p role="alert" className="text-danger">{text}</p>;
  return (
    <>
      <p className="max-w-prose pb-2 text-ink-2">
        Everything in RzWeb works without this server. It only gets what you send there yourself. <a className="underline underline-offset-2" href={server + '/privacy'} target="_blank" rel="noopener noreferrer">What it stores and for how long</a>
      </p>
      <SettingRow label="State" hint={new URL(server).host}>
        <p role="status" className="max-w-64 text-right text-ink-2">{state.problem ?? (state.value ? stateText(state.value) : 'Asking the server…')}</p>
      </SettingRow>
      <section className="border-t border-rule py-2.5">
        <h3 className="pb-1">Key</h3>
        <OnlineKey />
      </section>
      {key && <>
        <section className="border-t border-rule py-2.5">
          <h3>Files</h3>
          {list && <p className="text-xs text-ink-2">
            {formatSize(list.used)} of {formatSize(list.limit)} used. {list.kept_until ? `Everything is deleted on ${day(list.kept_until)} if you do not use it before.` : 'Nothing is stored yet.'}
          </p>}
          {problem(files.problem)}
          {!!list?.damaged && <p>Some files are damaged and cannot be opened any more.</p>}
          {!!list?.files.length && <ul className="mt-2 border-t border-rule">
            {list.files.map(({ name, size }) => (
              <li key={name} className="flex flex-wrap items-center justify-end gap-x-3 border-b border-rule py-1 last:border-b-0">
                <span translate="no" className="min-w-32 flex-1 [overflow-wrap:anywhere]">{name}</span>
                <span className="shrink-0 font-mono text-xs text-ink-2">{formatSize(size)}</span>
                <Button size="sm" variant="ghost" aria-label={'Delete ' + name} loading={busy === name} disabled={!!busy} onClick={event => void removeFile(event.currentTarget, name)}>Delete</Button>
              </li>
            ))}
          </ul>}
        </section>
        <section className="border-t border-rule py-2.5">
          <h3>AI apps</h3>
          <p className="pb-1 text-xs text-ink-2">An app that speaks MCP can work on these files. Give it this address, then sign in with your key.</p>
          <span className="group/value relative flex min-w-0 items-center gap-1 pointer-coarse:pr-8">
            <code translate="no" className="font-mono text-xs [overflow-wrap:anywhere]">{server}/mcp</code><CopyButton name="address" text={server + '/mcp'} />
          </span>
        </section>
        <SettingRow label="Delete everything" hint="Files, projects and connected apps, at once.">
          <Button size="sm" variant="destructive" loading={busy === 'all'} disabled={!!busy || !list?.kept_until} onClick={event => void removeAll(event.currentTarget)}>Delete everything</Button>
        </SettingRow>
      </>}
      {links.length > 0 && <section className="border-t border-rule py-2.5">
        <h3>Links made in this browser</h3>
        <ul className="mt-2 border-t border-rule">
          {links.map(link => (
            <li key={link.id} className="flex flex-wrap items-center justify-end gap-x-3 border-b border-rule py-1 last:border-b-0">
              <span translate="no" className="min-w-32 flex-1 [overflow-wrap:anywhere]">{link.name}</span>
              <span className="shrink-0 text-xs text-ink-2">ends {day(link.until)}</span>
              <Button size="sm" variant="ghost" aria-label={'Delete the link to ' + link.name} loading={busy === link.id} disabled={!!busy} onClick={event => void removeLink(event.currentTarget, link)}>Delete</Button>
            </li>
          ))}
        </ul>
      </section>}
    </>
  );
}
