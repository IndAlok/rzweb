import { useRef, useState } from 'react';
import { Button, Check, Dialog, DialogPanel } from '@/components/ui';
import { VisibleText } from '@/components/ui/VisibleText';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { keptDays, sendFile } from '@/lib/server/account';
import { onlineServer } from '@/lib/server/client';
import { toast } from '@/lib/toast';
import { useOnlineStore } from '@/stores/onlineStore';
import { projectName } from '../../../mcp/src/names';
import { OnlineKey } from './OnlineKey';

// the file goes into the account, where connected apps can open it.
export function SendDialog({ instance, name, close }: { instance: RizinInstance; name: string; close: () => void }) {
  const key = useOnlineStore(state => state.key);
  // a new key stays in sight, so that it can be copied.
  const [keyless] = useState(!key);
  const [bare, setBare] = useState(false);
  const [problem, setProblem] = useState('');
  const [stop, setStop] = useState<AbortController | null>(null);
  const send = useRef<HTMLButtonElement>(null);
  const title = projectName(name);

  const run = async () => {
    if (!key || stop) return;
    const sending = new AbortController();
    setStop(sending);
    setProblem('');
    try {
      const data = bare ? (await instance.exportBinary()).data : new Blob([await instance.exportProject('bundle') as BlobPart]);
      sending.signal.throwIfAborted();
      const sent = await sendFile(key, title.replace(/[\\/:*?"<>|]+/g, '_') + (bare ? '' : '.rzwebprj'), data, sending.signal);
      toast.success(`Sent ${sent.name}`, { description: 'It is listed in Settings under Online server.' });
      close();
    } catch (error) {
      if (!sending.signal.aborted) setProblem(reasonOf(error));
    } finally {
      setStop(null);
    }
  };
  const leave = () => {
    stop?.abort();
    close();
  };

  return (
    <Dialog open onOpenChange={leave}>
      <DialogPanel title={<>Send <span translate="no"><VisibleText text={title} /></span> to the online server?</>} focusFirst={key ? send : undefined}
        text={`It goes to ${new URL(onlineServer()!).host}, is stored encrypted with your key, and AI apps that you connect can work on it.`} submit={() => void run()}
        actions={<><Button type="button" variant="outline" onClick={leave}>Cancel</Button><Button ref={send} type="submit" loading={!!stop} disabled={!key}>Send</Button></>}>
        <div className="grid grid-cols-1 gap-4">
          <fieldset disabled={!!stop}>
            <legend className="sr-only">What to send</legend>
            <Check type="radio" name="what" checked={!bare} onChange={() => setBare(false)} label="The project" hint="The program with its names, comments, notes and analysis." />
            <Check type="radio" name="what" checked={bare} onChange={() => setBare(true)} label="Only the program" hint="With your byte edits, without anything else." />
          </fieldset>
          <p className="max-w-prose text-ink-2">The server deletes it {keptDays} days after the last use of your account. You can delete it earlier in Settings under Online server. A file there with the same name is replaced.</p>
          {keyless && <section className="border-t border-rule pt-3"><h3 className="pb-1">{key ? 'Your key' : 'You need a key first'}</h3><OnlineKey /></section>}
          {problem && <p role="alert" className="text-danger [overflow-wrap:anywhere]">{problem}</p>}
          {stop && <p role="status" className="sr-only">Sending {title}</p>}
        </div>
      </DialogPanel>
    </Dialog>
  );
}
