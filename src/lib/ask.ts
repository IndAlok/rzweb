import { create } from 'zustand';

export interface Question {
  id: number;
  title: string;
  text?: string;
  // the button that says yes.
  accept: string;
  danger?: boolean;
  // set for a question that wants a text.
  field?: { label: string; value: string; lines?: boolean; code?: boolean; hint?: string; most?: number };
  // a text that outlives the question. what is stored now, and what to do with the typed one when it is closed. null drops it.
  draft?: { stored: string; keep: (text: string | null) => void };
  // does what was asked for. while it refuses, the question stays open and shows the reason.
  take?: (text: string) => unknown;
  answer: (text: string | null) => void;
}

// asked one after the other.
export const useQuestions = create<{ questions: Question[] }>()(() => ({ questions: [] }));

let next = 0;

function ask(question: Omit<Question, 'id' | 'answer'>) {
  return new Promise<string | null>(resolve => {
    const id = ++next;
    const answer = (text: string | null) => {
      useQuestions.setState(({ questions }) => ({ questions: questions.filter(other => other.id !== id) }));
      resolve(text);
    };
    useQuestions.setState(({ questions }) => ({ questions: [...questions, { ...question, id, answer }] }));
  });
}

type Words = Partial<Pick<Question, 'text' | 'accept' | 'danger'>>;
type Asks = Words & Partial<NonNullable<Question['field']>> & Pick<Question, 'take' | 'draft'>;

export const confirmed = async (title: string, { accept = 'Continue', ...words }: Words = {}) => await ask({ title, accept, ...words }) !== null;

// null when it was cancelled.
export const askText = (title: string, { accept = 'Save', text, danger, take, draft, ...field }: Asks = {}) =>
  ask({ title, accept, text, danger, take, draft, field: { label: title, value: '', ...field } });
