import { useEffect, useRef, useState } from 'react';
import { Button, Input } from '@/components/ui';
import { noteShown } from '@/lib/failures';
import { confirmed } from '@/lib/ask';
import { copyText } from '@/lib/copy';
import { reasonOf } from '@/lib/rizin/projectInfo';
import { keptDays } from '@/lib/server/account';
import { toast } from '@/lib/toast';
import { useOnlineStore } from '@/stores/onlineStore';
import { newKey, readKey } from '../../../mcp/src/host/accountKey';

export function OnlineKey() {
  const key = useOnlineStore(state => state.key);
  const before = useRef(key);
  const next = useRef<HTMLButtonElement>(null);
  const [entered, setEntered] = useState('');
  const [problem, setProblem] = useState('');
  const [shown, setShown] = useState(false);

  // the button that made or forgot the key is gone, so move focus.
  useEffect(() => {
    if (key !== before.current) next.current?.focus();
    before.current = key;
  }, [key]);

  const keep = (key: string | null) => {
    try {
      useOnlineStore.getState().setKey(key);
      setEntered('');
      setProblem('');
      return true;
    } catch (error) {
      noteShown('online-key', error);
      setProblem('This browser could not save the key. ' + reasonOf(error));
      return false;
    }
  };

  const enter = () => {
    const text = entered.trim();
    if (!readKey(text)) setProblem('This is no key, or a part of it is missing. A key begins with rzw_ and has 60 characters.');
    else if (keep(text)) setShown(false);
  };

  const forget = async () => {
    if (await confirmed('Forget the key in this browser?', {
      accept: 'Forget key', danger: true, text: `Copy it first if you want to use its files again. The server cannot give it back. It deletes the files ${keptDays} days after the last use.`,
    }) && keep(null)) toast.success('This browser has forgotten the key');
  };

  const warning = problem && <p role="alert" className="text-danger">{problem}</p>;
  if (key) return (
    <div className="grid grid-cols-1 gap-2">
      <p translate="no" className="font-mono text-xs [overflow-wrap:anywhere]">{shown ? key : key.slice(0, 8) + '\u2026'}</p>
      {shown && <p className="max-w-prose text-ink-2">Keep a copy in a safe place. Whoever has this key has your files, and nobody can give it back to you.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" aria-pressed={shown} onClick={() => setShown(!shown)}>Show key</Button>
        <Button ref={next} type="button" size="sm" variant="outline" onClick={() => void copyText(key, 'the key')}>Copy key</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => void forget()}>Forget key</Button>
      </div>
      {warning}
    </div>
  );
  return (
    <div className="grid grid-cols-1 gap-2">
      <p className="max-w-prose text-ink-2">The key is your account: no name, no mail address. The server does not keep it, so if you lose it, the files are lost.</p>
      {/* no form: browsers don't report submit of a form nested in another, as in the send dialog. */}
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Key you already have" placeholder="rzw_…" autoComplete="off" spellCheck={false} aria-invalid={problem ? true : undefined}
          className="min-w-0 flex-1 font-mono sm:min-w-56" value={entered} onChange={event => { setEntered(event.target.value); setProblem(''); }}
          onKeyDown={event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            enter();
          }} />
        <Button type="button" variant="outline" disabled={!entered.trim()} onClick={enter}>Use key</Button>
      </div>
      <Button ref={next} type="button" className="justify-self-start" variant="outline" onClick={() => { if (keep(newKey())) setShown(true); }}>Make a new key</Button>
      {warning}
    </div>
  );
}
