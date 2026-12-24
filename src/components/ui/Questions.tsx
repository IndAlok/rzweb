import { useRef, type FormEvent } from 'react';
import { useQuestions, type Question } from '@/lib/ask';
import { cn } from '@/lib/utils';
import { Button } from './Button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './Dialog';

function Asked({ question: { title, text, accept, danger, field, answer } }: { question: Question }) {
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  const no = useRef<HTMLButtonElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    answer(input.current?.value ?? '');
  };
  const props = field && {
    'aria-label': field.label, defaultValue: field.value, maxLength: field.most, autoComplete: 'off', spellCheck: !field.code, className: cn('field w-full', field.code && 'font-mono text-xs'),
    onFocus: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) => event.currentTarget.select(),
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) answer(null); }}>
      {/* what cannot be taken back is not under the enter key */}
      <DialogContent data-question="" role={field ? 'dialog' : 'alertdialog'} aria-describedby={text ? undefined : ''} focusFirst={field ? input : danger ? no : yes} className="max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle className="[overflow-wrap:anywhere]">{title}</DialogTitle>
            {text && <DialogDescription className="whitespace-pre-line [overflow-wrap:anywhere]">{text}</DialogDescription>}
          </DialogHeader>
          {field && (field.lines
            ? <textarea ref={input} rows={5} {...props} onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit(event); }} />
            : <input ref={input} {...props} />)}
          {field?.hint && <p className="-mt-2 text-xs text-ink-2">{field.hint}</p>}
          <DialogFooter>
            <Button ref={no} type="button" variant="outline" onClick={() => answer(null)}>Cancel</Button>
            <Button ref={yes} type="submit" variant={danger ? 'destructive' : 'default'}>{accept}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// the first question that waits for an answer.
export function Questions() {
  const question = useQuestions(state => state.questions[0]);
  return question && <Asked key={question.id} question={question} />;
}
