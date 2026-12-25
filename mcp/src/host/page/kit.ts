import { newKey, readKey } from '../accountKey.js';

// what the pages of the server share. they run in old browsers too, so nothing newer than es2020 is used.
export const part = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export const facts = <T>() => JSON.parse(part('facts').textContent || '{}') as T;

export function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  Object.assign(element, props);
  element.append(...children);
  return element;
}

// the same units as the limits of the server.
export function sizeText(bytes: number) {
  const units = ['bytes', 'KiB', 'MiB', 'GiB'];
  let at = 0;
  let value = bytes;
  while (value >= 1000 && at < units.length - 1) {
    value /= 1024;
    at++;
  }
  return `${value >= 100 || !at ? Math.round(value) : Number(value.toFixed(1))} ${units[at]}`;
}

export const dayText = (time: number | string) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

// one line below the controls that tells how it went.
export function say(text: string, bad = false) {
  const line = part('said');
  line.textContent = text;
  line.className = bad ? 'bad' : '';
}

export async function ask<T = unknown>(path: string, { key, ...options }: RequestInit & { key?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (key) headers.authorization = 'Bearer ' + key;
  if (typeof options.body === 'string') headers['content-type'] = 'application/json';
  let response: Response;
  try {
    response = await fetch(path, { ...options, headers });
  } catch {
    throw new Error('The server does not answer. Check your connection and try again.');
  }
  const answer = await response.json().catch(() => ({})) as T & { message?: string };
  if (!response.ok) throw new Error(answer.message || `The server answered with the error ${response.status}.`);
  return answer;
}

// runs what a button starts. meanwhile the button waits, and a failure is said below.
export async function run(button: HTMLButtonElement, task: () => Promise<unknown>) {
  if (button.getAttribute('aria-disabled') === 'true') return;
  button.setAttribute('aria-disabled', 'true');
  try {
    await task();
  } catch (error) {
    say((error as Error).message, true);
  } finally {
    button.removeAttribute('aria-disabled');
  }
}

export async function copy(text: string, field: HTMLInputElement) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    field.select();
    if (!document.execCommand('copy')) throw new Error('The browser did not copy it. Select the key and copy it yourself.');
  }
}

// the field for the key, and the way to a new one.
export function keyForm(done: (key: string) => Promise<unknown>) {
  const form = part<HTMLFormElement>('who');
  const field = part<HTMLInputElement>('key');
  const show = part<HTMLButtonElement>('show');
  const visible = (on: boolean) => {
    field.type = on ? 'text' : 'password';
    show.textContent = on ? 'Hide' : 'Show';
  };
  let made = '';
  show.onclick = () => visible(field.type === 'password');
  part('make').onclick = () => {
    made = field.value = newKey();
    field.autocomplete = 'new-password';
    visible(true);
    part('made').hidden = false;
    part<HTMLInputElement>('saved').checked = false;
    say('');
    part('copy').focus();
  };
  part('copy').onclick = event => run(event.currentTarget as HTMLButtonElement, async () => {
    await copy(made, field);
    say('Copied.');
  });
  part('keep').onclick = () => {
    const url = URL.createObjectURL(new Blob([`RzWeb key for ${location.host}\n${made}\n`], { type: 'text/plain' }));
    make('a', { href: url, download: `rzweb-key-${location.hostname}.txt` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  field.oninput = () => { part('made').hidden = field.value !== made || !made; };
  form.onsubmit = event => {
    event.preventDefault();
    const key = field.value.trim();
    if (!readKey(key)) {
      say(key ? 'This is not a key. It starts with rzw_ and has 60 characters. Check it for a typing mistake.' : 'Enter the key of your account, or make a new one.', true);
      field.focus();
    } else if (key === made && !part<HTMLInputElement>('saved').checked) {
      say('Save the key first, then tick the box. Nobody can give it back to you.', true);
      part('saved').focus();
    } else void run(part<HTMLButtonElement>('go'), () => done(key));
  };
}
