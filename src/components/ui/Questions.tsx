import { useRef } from 'react';
import { useQuestions, type Question } from '@/lib/ask';
import { cn } from '@/lib/utils';
import { visibleLines, visibleText } from '@/lib/visibleText';
import { Button } from './Button';
import { Dialog, DialogPanel } from './Dialog';

function Asked({ question: { title, text, accept, danger, field, answer } }: { question: Question }) {
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const submit = () => answer(input.current?.value ?? '');
  const props = field && {
    'aria-label': field.label, defaultValue: field.value, maxLength: field.most, autoComplete: 'off', spellCheck: !field.code, className: cn('field w-full', field.code && 'font-mono text-xs'),
    onFocus: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => event.currentTarget.select(),
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) answer(null); }}>
      {/* what cannot be taken back is not under the enter key */}
      <DialogPanel data-question="" role={field ? 'dialog' : 'alertdialog'} width="sm" title={visibleText(title)} text={text && <span className="whitespace-pre-line">{visibleLines(text)}</span>}
        focusFirst={field ? input : danger ? no : yes} submit={submit} actions={<>
          <Button ref={no} type="button" variant="outline" onClick={() => answer(null)}>Cancel</Button>
          <Button ref={yes} type="submit" variant={danger ? 'destructive' : 'default'}>{accept}</Button>
        </>}>
        {field && <>
          {field.lines
            ? <textarea ref={input} rows={5} {...props} onKeyDown={event => {
              if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
              event.preventDefault();
              submit();
            }} />
            : <input ref={input} {...props} />}
          {field.hint && <p className="mt-1 text-xs text-ink-2">{field.hint}</p>}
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
