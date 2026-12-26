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

export const confirmed = async (title: string, { accept = 'Continue', ...words }: Words = {}) => await ask({ title, accept, ...words }) !== null;

// null when it was cancelled.
export const askText = (title: string, { accept = 'Save', text, danger, ...field }: Words & Partial<NonNullable<Question['field']>> = {}) =>
  ask({ title, accept, text, danger, field: { label: title, value: '', ...field } });
