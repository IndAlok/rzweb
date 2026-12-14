import { create } from 'zustand';

export interface Question {
  id: number;
  title: string;
  text?: string;
  accept: string;
  danger?: boolean;
  field?: { label: string; value: string; lines?: boolean; code?: boolean; hint?: string; most?: number };
  draft?: { stored: string; keep: (text: string | null) => void };
  take?: (text: string) => unknown;
  answer: (text: string | null) => void;
}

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

export const askText = (title: string, { accept = 'Save', text, danger, take, draft, ...field }: Asks = {}) =>
  ask({ title, accept, text, danger, take, draft, field: { label: title, value: '', ...field } });
