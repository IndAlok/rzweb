import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { notesLimit } from '../../../mcp/src/projectExtras';
import { Button, MenuButton, type MenuEntry } from '@/components/ui';
import { confirmed } from '@/lib/ask';
import { placesOf } from '@/lib/assistant/answerText';
import { called, hostOf, smallContext } from '@/lib/assistant/providers';
import { setupOf, useSetup } from '@/lib/assistant/setupStore';
import { noteOf, sumOf, usedText } from '@/lib/assistant/talk';
import { allow, ask, choose, decide, goOn, openTalks, questionKey, remove, stop, takeBack, useTalks, type Program } from '@/lib/assistant/talks';
import type { Address } from '@/lib/rizin/analysisModel';
import { useKept, useNotes } from '@/hooks';
import { composes } from '@/lib/shortcuts';
import { toast } from '@/lib/toast';
import { cutText } from '@/lib/visibleText';
import { QuestionLog } from './QuestionLog';

export interface AssistantProps {
  // the id of the open project.
  project: string;
  // a private tab. its conversations are never stored.
  temporary: boolean;
  program: Program;
  // the question whose changes can be taken back.
  undoQuestion?: string;
  functions: Parameters<typeof placesOf>[0]['functions'];
  sections: Parameters<typeof placesOf>[0]['sections'];
  offsetOf: (address: Address) => number | null;
  open: (address: Address) => void;
  settings: () => void;
  // the beginning of a question from another view, until it stands in the field.
  question?: string;
  onQuestionTaken: () => void;
}

const failed = (error: unknown) => { toast.error(error instanceof Error ? error.message : String(error)); };
const outcomes = { done: 'The answer is complete.', empty: 'The model has answered without a text.', length: 'The answer was cut.', long: 'The conversation is too long.',
  refused: 'The question was refused.', rounds: 'The model asks whether it should go on.', stopped: 'Stopped.', problem: '' };

const cut = (text: string) => text.length > 60 ? [...text].slice(0, 60).join('') + '…' : text;
const sizeOf = (node: Element) => `${node.clientWidth} ${node.clientHeight}`;
const Notice = ({ children }: { children: ReactNode }) => <p className="shrink-0 border-b border-rule px-3 py-2 text-xs text-ink-2">{children}</p>;

export function AssistantView({ project, temporary, program, undoQuestion, functions, sections, offsetOf, open, settings, question, onQuestionTaken }: AssistantProps) {
  const { list, current, running, allowed, error } = useTalks(all => all[project]) ?? {};
  const state = useSetup(), setup = useMemo(() => setupOf(state), [state]);
  const [text, setText] = useKept('assistant-question', '');
  const notes = useNotes(project, temporary);
  const places = useMemo(() => placesOf({ functions, sections, offsetOf }), [functions, sections, offsetOf]);
  const [asking, setAsking] = useState(false);
  const log = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), atEnd = useRef(true), size = useRef('');
  const label = useId();
  const talk = list?.find(({ id }) => id === current), last = talk?.questions[talk.questions.length - 1];

  useEffect(() => { void openTalks(project, temporary); }, [project, temporary]);
  useEffect(() => {
    if (question === undefined) return;
    setText(before => before.trim() ? before.trimEnd() + '\n' + question : question);
    onQuestionTaken();
    field.current?.focus();
  }, [question, onQuestionTaken, setText]);
  // new lines stay in sight unless the person has scrolled up. a pane that changes its size scrolls too, that does not count.
  const toEnd = () => { if (atEnd.current && log.current) log.current.scrollTop = log.current.scrollHeight; };
  useLayoutEffect(toEnd, [talk, running]);
  const ready = !!setup;
  useEffect(() => {
    if (!ready || !log.current) return;
    const watch = new ResizeObserver(() => { size.current = sizeOf(log.current!); toEnd(); });
    watch.observe(log.current);
    return () => watch.disconnect();
  }, [ready]);

  if (!setup) return (
    <div className="h-full space-y-3 overflow-y-auto p-3">
      <p>Ask what a function does, where something is checked or what a name could be. The assistant looks it up in the open program and shows each step.</p>
      <p>It works with a key of your own from Anthropic, OpenAI, OpenRouter or Google, or with a model on your computer.</p>
      <p>Nothing is sent before you ask. Then the question and what the tools return go to that provider, never the whole file.</p>
      <Button onClick={settings}>Set up a provider</Button>
    </div>
  );

  const host = hostOf(setup.address);
  // a button that goes away gives the cursor to the conversation, not to nothing.
  const toLog = () => { if (document.activeElement !== field.current) log.current?.focus(); };
  const agreed = async () => {
    if (state.told.includes(host)) return true;
    const agrees = await confirmed(`Send this question to ${host}?`, {
      text: `Your question and what the tools return about the program go to ${host}: code, strings, names and comments, for example.${talk ? ' So does everything that was asked and answered in this conversation before.' : ''} The whole file is never sent.`, accept: 'Send',
    });
    if (agrees) useSetup.setState(({ told }) => ({ told: [...told, host] }));
    return agrees;
  };
  const send = async () => {
    const wanted = text.trim();
    if (!wanted || running || asking) return;
    setAsking(true);
    try {
      if (!await agreed()) return;
      setText('');
      toLog();
      atEnd.current = true;
      // the question stands in the log from here on, or it could not be asked and comes back.
      ask(project, wanted, setup, program, temporary).catch(reason => { setText(before => before || wanted); failed(reason); });
    } finally {
      setAsking(false);
    }
  };
  const halt = () => { stop(project); toLog(); };
  const again = async () => {
    if (asking) return;
    setAsking(true);
    try {
      if (!await agreed()) return;
      toLog();
      goOn(project, setup, program, temporary).catch(failed);
    } finally {
      setAsking(false);
    }
  };
  const fresh = () => { choose(project); field.current?.focus(); };
  const drop = async () => {
    if (talk && await confirmed(`Delete the conversation that begins with “${cut(talk.questions[0].text)}”?`, { text: 'It cannot be brought back. The project and its other conversations stay.', accept: 'Delete', danger: true })) await remove(project, talk.id).catch(failed);
  };
  const mine = running && running.id === current;
  const permission = talk && {
    decide: (decision: Parameters<typeof decide>[1]) => { toLog(); decide(project, decision); },
    allow: (need: Parameters<typeof allow>[2]) => { toLog(); allow(project, talk.id, need, true); decide(project, 'apply'); },
  };
  const proposed = !!mine && !!last?.steps.some(({ state }) => state === 'asks');
  const permit = (need: Parameters<typeof allow>[2], label: string): MenuEntry[] => talk ? [{ label, checked: !!allowed?.[talk.id]?.[need], run: () => allow(project, talk.id, need, !allowed?.[talk.id]?.[need]) }] : [];
  const note = talk && [notes.text?.trimEnd(), noteOf(talk)].filter(Boolean).join('\n\n');
  const addNote = async () => { if (note && await notes.change(note)) toast.success('The conversation stands in the project notes.'); };
  const entries = (): MenuEntry[] => [
    { label: 'New conversation', run: fresh, blocked: talk ? undefined : 'This one is new.' },
    { label: 'Delete conversation', run: () => void drop(), blocked: talk ? undefined : 'Nothing was asked yet.' },
    { label: 'Add to project notes', run: () => void addNote(), blocked: !note ? 'Nothing was asked yet.' : !last?.end ? 'The answer is still being written.'
      : notes.text === undefined ? notes.error || 'The notes are being read.' : note.length > notesLimit ? 'The notes have no room for this conversation.' : undefined },
    ...permit('changes', 'Allow changes in this conversation'), ...permit('commands', 'Allow commands in this conversation'),
    { label: 'Assistant settings', run: settings },
    ...(list ?? []).map(({ id, questions: [first] }) => ({ label: cutText(first.text.split('\n')[0], 60), run: () => choose(project, id), checked: id === current, choice: true as const })),
  ];
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey && !composes(event.nativeEvent)) {
      event.preventDefault();
      void send();
    }
  };
  const small = smallContext(setup);

  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={event => { if (event.key === 'Escape' && running && !composes(event.nativeEvent)) { event.preventDefault(); halt(); } }}>
      <div className="flex shrink-0 items-center gap-2 border-b border-rule px-3 py-1 text-xs text-ink-2">
        <span className="min-w-0 flex-1 truncate" title={`Questions go to ${host}`}>To {host}, {setup.model.name}</span>
        {talk && <span className="hidden truncate min-[480px]:inline">{usedText(sumOf(talk.questions.map(({ usage }) => usage)))}</span>}
        <MenuButton label="Conversations" entries={entries}>{props => <Button variant="ghost" size="sm" {...props}>Conversations</Button>}</MenuButton>
      </div>
      {error && <p role="alert" className="shrink-0 border-b border-rule px-3 py-2 text-xs text-danger">{error}</p>}
      {notes.error && <p role="alert" className="shrink-0 border-b border-rule px-3 py-2 text-xs text-danger">{notes.error}</p>}
      {small && <Notice>{small}</Notice>}
      <div ref={log} role="region" aria-label="Conversation" tabIndex={0} className="min-h-0 flex-1 overflow-y-auto"
        onScroll={({ currentTarget: node }) => { if (sizeOf(node) === size.current) atEnd.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40; }}>
        {talk ? talk.questions.map((asked, at) => (
          <QuestionLog key={at} question={asked} places={places} open={open} running={!!mine && asked === last} pause={mine && asked === last ? running.waiting : null}
            permission={mine && asked === last ? permission : undefined}
            takeBack={!running && undoQuestion === questionKey(talk, at) ? () => { toLog(); takeBack(project, talk.id, at, program, temporary).catch(failed); } : undefined}
            again={asked === last && !running ? () => void again() : undefined} fresh={fresh} settings={settings} />
        )) : list && <p className="p-3 text-ink-2">{temporary ? 'This tab is private. Its conversations end with it.' : 'Conversations stay with the project in this browser until you delete them. An export leaves them out, unless you add one to the project notes.'}</p>}
      </div>
      <p aria-live="polite" aria-atomic="true" className="sr-only">{proposed ? 'A proposal waits for you.' : mine ? `${called(setup)} works on it.` : last?.end ? outcomes[last.end] : ''}</p>
      <form className="flex shrink-0 items-end gap-2 border-t border-rule p-2" onSubmit={event => { event.preventDefault(); void send(); }}>
        <label htmlFor={label} className="sr-only">Question</label>
        <textarea id={label} ref={field} data-first="" rows={Math.min(8, Math.max(2, text.split('\n').length))} value={text} placeholder="Ask about this program" className="field min-w-0 flex-1 resize-none"
          onChange={event => setText(event.target.value)} onKeyDown={onKeyDown} />
        {running ? <Button type="button" variant="outline" onClick={halt}>Stop</Button> : <Button type="submit" disabled={!text.trim() || asking || !list}>Ask</Button>}
      </form>
    </div>
  );
}
