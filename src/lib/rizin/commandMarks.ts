import { useEffect, useState } from 'react';
import type { CommandMark } from '../../../mcp/src/runtimeInventory';
import { whyUnavailable } from '../../../mcp/src/unavailable';
import { stripAnsi } from '../utils/format';

export type CommandMarks = ReadonlyMap<string, CommandMark>;
export interface Asked { base: string; pin: string; evidence: string }
export type Told = { marks: [string, CommandMark][] } | { error: string };

const PATIENCE = 5000;
const none: CommandMarks = new Map();
let marks: Promise<CommandMarks> | undefined;

function read(asked: Asked) {
  const worker = new Worker(new URL('./commandMarks.worker.ts', import.meta.url), { type: 'module', name: 'command-marks' });
  let timer: ReturnType<typeof setTimeout>;
  return new Promise<CommandMarks>((resolve, reject) => {
    timer = setTimeout(() => reject(new Error('No answer for 5 seconds.')), PATIENCE);
    worker.onmessage = ({ data }: MessageEvent<Told>) => 'marks' in data ? resolve(new Map(data.marks)) : reject(new Error(data.error));
    worker.onerror = event => reject(new Error(event.message || 'Its worker does not start.'));
    worker.postMessage(asked);
  }).finally(() => {
    clearTimeout(timer);
    worker.terminate();
  });
}

// the commands that the comparison with native rizin did not verify. empty when the engine has no report, which the settings tell.
export function commandMarks(): Promise<CommandMarks> {
  const { VITE_WASM_BASE_URL: base, VITE_RIZIN_MANIFEST_SHA256: pin, VITE_RIZIN_INVENTORY_SHA256: evidence } = import.meta.env;
  if (!base || !pin || !evidence) return Promise.resolve(none);
  return marks ??= read({ base: base.replace(/\/+$/, ''), pin, evidence }).catch((error: Error) => {
    // the next one who looks asks again.
    marks = undefined;
    throw new Error('Could not read which commands are verified. ' + error.message);
  });
}

// they are read when somebody looks at commands, not before.
export function useCommandMarks(wanted: boolean) {
  const [state, setState] = useState<{ marks: CommandMarks; problem?: string }>({ marks: none });
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    commandMarks().then(found => { if (!gone) setState({ marks: found }); }, (error: Error) => { if (!gone) setState({ marks: none, problem: error.message }); });
    return () => { gone = true; };
  }, [wanted]);
  return state;
}

// the command whose help a line asks for, as in `af?`.
export const helpOf = (command: string) => /^\s*([^\s?~|>;@]*)\?{1,2}\s*$/.exec(command)?.[1];

// puts the word behind each row of a help text, such as `| afl[jq]   # List functions`.
export function markHelp(lines: string[], found: CommandMarks) {
  return lines.map(line => {
    const [, name, kinds = ''] = /^\| ([^\s[<]+)(?:\[([^\]\s]+)\])?/.exec(stripAnsi(line)) ?? [];
    if (!name) return line;
    const words: Record<string, string[]> = {};
    for (const each of [name, ...kinds.replace('?', '')].map((part, i) => i ? name + part : part)) {
      const word = whyUnavailable(each) ? 'not possible here' : found.get(each)?.status;
      if (word) (words[word] ??= []).push(each);
    }
    const said = Object.entries(words).map(([word, names]) => names.length === 1 && names[0] === name ? word : `${word}: ${names.join(', ')}`);
    return said.length ? `${line}  \x1b[90m${said.join('; ')}\x1b[0m` : line;
  });
}

export const markText = (name: string, { status, reason }: CommandMark) => `${name} is ${status}. ${reason.replace(/\.$/, '')}.`;
