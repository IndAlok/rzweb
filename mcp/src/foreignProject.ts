import { address64 } from './location.js';
import { forEarlier } from './earlierProject.js';
import { asFileName, changedName } from './names.js';
import { parseNativeJson } from './nativeJson.js';
import { optionsInRizin, type OpenedWith } from './startOptions.js';
import type { RawTarget } from './target.js';
import { editSection, readSection } from './revision.js';

type Run = (command: string) => string;

function rows(run: Run, command: string): Record<string, unknown>[] {
  const value = parseNativeJson(run(command));
  return Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : [];
}

// the browser names an open file by its hash, and rizin saves that name with the project. a file for rizin keeps the hash beside it.
const hashStart = (text: string) => /^(?:raw=\/work\/([0-9a-f]{16})-|rzweb=([0-9a-f]{16})$)/m.exec(text)?.slice(1).find(Boolean);

export interface ForRizin {
  rzdb: Uint8Array;
  name: string;
  // nobody has the binary as a file yet: its bytes were changed, or it was read from an archive or from text.
  unsaved: boolean;
  fromText: boolean;
  target?: RawTarget;
  loadBase?: string;
  startOptions?: OpenedWith;
}
export type OpenInRizin = Omit<ReturnType<typeof forRizin>, 'rzdb' | 'lost'>;

// rizin looks for the binary beside the project first. binary is the name that it needs there, options what it cannot take from the project.
export function forRizin({ rzdb: project, name, unsaved, fromText, target, loadBase, startOptions }: ForRizin, release?: '0.9') {
  const { rzdb, lost } = release ? forEarlier(project) : { rzdb: project, lost: undefined };
  const binary = unsaved || fromText ? changedName(name, fromText) : asFileName(name);
  const started = startOptions && optionsInRizin(startOptions);
  const regions = target?.regions?.length ?? 1;
  return {
    binary, lost, regions,
    saved: binary === asFileName(name),
    options: [
      target && (started || release || regions > 1) ? `-n -m ${target.base}` : (started || release) && loadBase ? '-B ' + loadBase : undefined, started,
    ].filter(Boolean).join(' ') || undefined,
    rzdb: editSection(rzdb, '/core/file', text => {
      const hash = hashStart(text);
      return text.replace(/^(?:absolute|raw|relative|rzweb)=.*\n/gm, '')
        .replace('\n', `\nraw=${binary}\nrelative=${binary}\n${hash ? `rzweb=${hash}\n` : ''}`);
    }),
  };
}

export function savedHere(rzdb: Uint8Array, hash: string) {
  const prefix = hashStart(readSection(rzdb, '/core/file') ?? '');
  if (prefix && !hash.startsWith(prefix)) throw new Error('This project was saved from another file. Open its own binary first.');
  return Boolean(prefix);
}

// what to do with the file, as commands. save says how to get a binary that is not the one that was opened.
export function howToOpen(file: string, { binary, saved, options, regions }: OpenInRizin, save: string) {
  const quoted = (name: string) => /^[\w.+-]+$/.test(name) ? name : `'${name.replace(/'/g, "'\\''")}'`;
  const [project, program] = [quoted(file), quoted(binary)];
  return (saved ? '' : save + ' ') + (options
    ? `Rizin does not take from this project how the file was loaded. Open the binary with "rizin ${options} ${program}"${regions > 1 ? ', map its other regions with om' : ''} and run "Poo ${project}".`
    : `Put ${binary} into the same folder and open both with "rizin -p ${project}". If the binary has another name, open it in Rizin and run "Poo ${project}".`);
}

export function fileLayout(run: Run) {
  return new Set(rows(run, 'flj')
    .filter(row => /^(section|segment|entry)/.test(String(row.name)))
    .map(row => row.name + '@' + address64(row.offset)));
}

// rizin itself stores no file hash, so compare what the loader and the analysis found.
export function checkProjectFile(run: Run, layout: Set<string>) {
  const described = [...fileLayout(run)];
  const unknown = described.filter(flag => !layout.has(flag));
  const maps = rows(run, 'omlj').flatMap(row => {
    const from = address64(row.from);
    const to = address64(row.to);
    return from && to ? [[BigInt(from), BigInt(to)]] : [];
  });
  const functions = rows(run, 'aflj').flatMap(row => address64(row.offset) ?? []).map(BigInt);
  const outside = functions.filter(at => !maps.some(([from, to]) => at >= from && at < to));
  if (unknown.length * 2 > described.length || outside.length * 2 > functions.length) {
    throw new Error('This project describes addresses that the open file does not have. Open its own binary first.');
  }
}
