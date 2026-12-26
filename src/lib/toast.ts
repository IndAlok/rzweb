import type { ReactNode } from 'react';
import { create } from 'zustand';
import { visibleLines } from './visibleText';

export interface NoticeOptions {
  id?: string | number;
  description?: ReactNode;
  // milliseconds, or Infinity to stay until it is closed.
  duration?: number;
  action?: { label: string; onClick: () => void };
  // the open project it is about, null for the app itself. without one it is the project in front.
  project?: string | null;
}

export interface Notice extends NoticeOptions {
  id: string | number;
  kind: 'plain' | 'warning' | 'error';
  title: ReactNode;
  place?: string;
}

export interface Message {
  id: string | number;
  text: ReactNode;
  busy: boolean;
}

interface Messages {
  // what needs a decision or went wrong.
  notices: Notice[];
  // the newest one that is not a warning. a reader says it once, also when it is the last one left.
  offer?: Notice['id'];
  // the last thing that worked, shown in the status line.
  message: Message | null;
  // where notices show: in the page, then in each dialog above it.
  places: string[];
}

export const useMessages = create<Messages>()(() => ({ notices: [], message: null, places: [] }));

// names of files and functions stand in these messages.
const shown = (text: ReactNode) => typeof text === 'string' ? visibleLines(text) : text;

let next = 0;
let front: string | null = null;
let held = false;
const timers = new Map<string | number, ReturnType<typeof setTimeout>>();

function clearTimer(id: string | number) {
  clearTimeout(timers.get(id));
  timers.delete(id);
}

function dismiss(id?: string | number) {
  if (id === undefined) for (const known of [...timers.keys()]) clearTimer(known);
  else clearTimer(id);
  useMessages.setState(({ notices, message }) => ({
    notices: id === undefined ? [] : notices.filter(notice => notice.id !== id),
    message: id === undefined || message?.id === id ? null : message,
  }));
}

function expire(id: string | number, duration: number) {
  clearTimer(id);
  if (Number.isFinite(duration)) timers.set(id, setTimeout(() => dismiss(id), duration));
}

function notify(kind: Notice['kind'], title: ReactNode, options: NoticeOptions = {}, duration = Infinity) {
  const id = options.id ?? 'notice-' + ++next;
  dismiss(id);
  useMessages.setState(({ notices, offer, places }) => ({ notices: [...notices, { duration, project: front, place: places[places.length - 1], ...options, description: shown(options.description), id, kind, title: shown(title) }], offer: kind === 'plain' ? id : offer }));
  if (!held) expire(id, options.duration ?? duration);
  return id;
}

// which project is in front and which are open. what was said about another one goes with it.
export function followProjects(shown: string | null, open: readonly string[]) {
  front = shown;
  for (const { id, project } of useMessages.getState().notices) if (project && !open.includes(project)) dismiss(id);
}

export function openPlace(place: string) {
  useMessages.setState(({ places }) => ({ places: [...places, place] }));
  return () => useMessages.setState(({ places }) => ({ places: places.filter(other => other !== place) }));
}

// what a closed dialog leaves behind shows in the page.
export const noticesAt = ({ notices, places }: Messages, place: string) =>
  notices.filter(notice => (notice.place && places.includes(notice.place) ? notice.place : places[0]) === place);

// no notice goes while someone points at one or has the keyboard there. after that each has its full time again.
export function holdNotices(hold: boolean) {
  if (hold === held) return;
  held = hold;
  for (const { id, duration = Infinity } of useMessages.getState().notices) if (hold) clearTimer(id); else expire(id, duration);
}

function say(text: ReactNode, options: NoticeOptions = {}, busy = false) {
  const id = options.id ?? 'message-' + ++next;
  dismiss(id);
  const previous = useMessages.getState().message;
  if (previous) clearTimer(previous.id);
  const { description } = options;
  const full = typeof text === 'string' && typeof description === 'string' ? text.replace(/[.:]$/, '') + '. ' + description : text;
  useMessages.setState({ message: { id, text: shown(full), busy } });
  expire(id, busy ? Infinity : options.duration ?? 5000);
  return id;
}

// an error stays until it is closed, one with an undo for ten seconds.
export const toast = Object.assign(
  (title: ReactNode, options?: NoticeOptions) => options?.action ? notify('plain', title, options, 10_000) : say(title, options),
  {
    success: (text: ReactNode, options?: NoticeOptions) => say(text, options),
    info: (text: ReactNode, options?: NoticeOptions) => say(text, options),
    loading: (text: ReactNode, options?: NoticeOptions) => say(text, options, true),
    warning: (title: ReactNode, options?: NoticeOptions) => notify('warning', title, options),
    error: (title: ReactNode, options?: NoticeOptions) => notify('error', title, options),
    dismiss,
  },
);
