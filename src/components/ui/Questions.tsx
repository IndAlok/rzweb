import { useEffect, useId, useRef, useState } from 'react';
import { useQuestions, type Question } from '@/lib/ask';
import { reasonOf } from '@/lib/reasons';
import { composes, linesKeys, savesLines } from '@/lib/shortcuts';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { visibleLines, visibleText } from '@/lib/visibleText';
import { Button } from './Button';
import { Dialog, DialogPanel } from './Dialog';
import { HiddenNote } from './HiddenNote';

function Asked({ question: { title, text, accept, danger, field, draft, take, answer } }: { question: Question }) {
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const id = useId();
  const [typed, setTyped] = useState(field?.value ?? '');
  const yes = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  const submit = async () => {
    if (busy) return;
    const text = input.current?.value ?? '';
    if (take) {
      setBusy(true);
      setProblem('');
      try {
        await take(text);
      } catch (error) {
        if (!open.current) return void toast.error(reasonOf(error));
        setProblem(reasonOf(error));
        setBusy(false);
        return input.current?.focus();
      }
    }
    draft?.keep(null);
    answer(text);
  };
  const changed = draft && typed !== draft.stored;
  const close = () => {
    draft?.keep(changed ? typed : null);
    answer(null);
  };
  const drop = () => {
    draft?.keep(null);
    answer(null);
  };
  const props = field && {
    'aria-label': field.label, defaultValue: field.value, maxLength: field.most, autoComplete: 'off', spellCheck: !field.code, className: cn('field w-full', field.code && 'font-mono text-xs'),
    readOnly: busy, 'aria-invalid': problem ? true as const : undefined, 'aria-describedby': problem ? id + 'problem' : undefined,
    onInput: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => { setTyped(event.currentTarget.value); setProblem(''); },
    onFocus: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => event.currentTarget.select(),
  };
  const hint = [field?.hint, field?.lines && linesKeys(accept, !!draft)].filter(Boolean).join(' ');
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      {/* what cannot be taken back is not under the enter key */}
      <DialogPanel data-question="" role={field ? 'dialog' : 'alertdialog'} width="sm" title={visibleText(title)} text={text && <span className="whitespace-pre-line">{visibleLines(text)}</span>}
        focusFirst={field ? input : danger ? no : yes} submit={() => void submit()} actions={<>
          <Button ref={no} type="button" variant="outline" onClick={drop}>{changed ? 'Discard' : 'Cancel'}</Button>
          <Button ref={yes} type="submit" variant={danger ? 'destructive' : 'default'}>{accept}</Button>
        </>}>
        {field && <>
          {field.lines
            ? <textarea ref={input} rows={5} {...props} onKeyDown={event => {
              if (composes(event.nativeEvent) || !savesLines(event)) return;
              event.preventDefault();
              void submit();
            }} />
            : <input ref={input} {...props} />}
          {problem && <p id={id + 'problem'} role="alert" className="mt-1 text-xs text-danger [overflow-wrap:anywhere]">{visibleText(problem)}</p>}
          <HiddenNote text={typed} />
          {hint && <p className="mt-1 text-xs text-ink-2">{hint}</p>}
        </>}
      </DialogPanel>
    </Dialog>
  );
}

// the first question that waits for an answer.
export function Questions() {
  const question = useQuestions(state => state.questions[0]);
  return question && <Asked key={question.id} question={question} />;
}
