import { joinBytes, sameBytes } from './fileBytes.js';
import { address64 } from './location.js';
import { ToolError } from './toolError.js';

export const noBase = '0xffffffffffffffff';

// A revision depends on its immutable origin and its own payloads. Provenance
// links may point to a pruned snapshot and are never required for decoding.
export interface RevisionOrigin {
  kind: 'fork' | 'restore';
  contextId: string;
  revisionId: string;
}

export interface RevisionIdentity {
  // 3 is a project with a file above the bound for whole files. its working hash is the one of imageHash.
  format: 2 | 3;
  originalHash: string;
  workingHash: string;
  databaseHash: string;
  workingBytes: number;
  databaseBytes: number;
  runtimeKey?: string;
  derivedFrom?: RevisionOrigin;
}

// the last save of the analysis that ran before the first change. the newest row comes first.
export function untouchedAnalysis(history: { id: string; reason: string }[]) {
  let i = history.length;
  while (i && ['open', 'manual'].includes(history[i - 1].reason)) i--;
  const first = i;
  while (i && history[i - 1].reason === 'analysis') i--;
  return i < first ? history[i].id : undefined;
}

export function checkRevision(
  identity: RevisionIdentity | undefined,
  originalHash: string, workingHash: string, databaseHash: string,
  workingBytes: number, databaseBytes: number,
) {
  // v1 revisions are still readable. Do not manufacture evidence about
  // their original contents when opening an older project.
  if (identity === undefined) return;
  if (identity?.format !== 2 && identity?.format !== 3) throw new Error('Unknown revision format.');
  if (identity.originalHash !== originalHash) throw new Error('This version belongs to another file.');
  if (identity.workingHash !== workingHash || identity.workingBytes !== workingBytes)
    throw new Error('The changed bytes do not match the saved version.');
  if (identity.databaseHash !== databaseHash || identity.databaseBytes !== databaseBytes)
    throw new Error('The names and comments do not match the saved version.');
}

// the seek, the project path and the edit lock change without any analysis. leave
// them out when deciding whether a project has something new to save.
const passing: Record<string, RegExp> = {
  '/core': /^offset=.*\n/m,
  '/core/config': /^(?:prj\.file|io\.cache)=.*\n/gm,
  '/core/seek': /[^]+/,
};

const encoder = new TextEncoder();

// a section goes from its title to the next line that begins with a slash. projects have many megabytes, so none of this makes text of a whole one.
function* sectionsOf(rzdb: Uint8Array): Generator<[start: number, end: number]> {
  let start = 0;
  // slashes are rare in a project.
  for (let at = rzdb.indexOf(47, 1); at > 0; at = rzdb.indexOf(47, at + 1)) {
    if (rzdb[at - 1] !== 10) continue;
    yield [start, at];
    start = at;
  }
  if (start < rzdb.length) yield [start, rzdb.length];
}

function rangeOf(rzdb: Uint8Array, path: string) {
  const title = encoder.encode(path + '\n');
  for (const [start, end] of sectionsOf(rzdb)) if (title.every((byte, i) => rzdb[start + i] === byte)) return { start, end };
  return null;
}

function findSection(rzdb: Uint8Array, path: string) {
  const range = rangeOf(rzdb, path);
  try {
    return range && { ...range, text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(rzdb.subarray(range.start, range.end)) };
  } catch {
    throw new ToolError('damaged-project', `${path} is not UTF-8.`);
  }
}

export const readSection = (rzdb: Uint8Array, path: string) => findSection(rzdb, path)?.text;

// the number of functions, without making text of a whole project. each has a line of its own.
export function functionCount(rzdb: Uint8Array) {
  const title = encoder.encode('/core/analysis/functions\n');
  const next = (at: number) => (rzdb.indexOf(10, at) + 1) || rzdb.length;
  let at = 0;
  while (at < rzdb.length && !(rzdb[at] === title[0] && title.every((byte, i) => rzdb[at + i] === byte))) at = next(at);
  let count = 0;
  for (at += title.length; at < rzdb.length && rzdb[at] !== 10; at = next(at)) count++;
  return count;
}

// a section of a project with another text. everything else keeps its bytes.
export function editSection(rzdb: Uint8Array, path: string, change: (text: string) => string) {
  const section = findSection(rzdb, path);
  if (!section) return rzdb;
  const { start, end, text } = section;
  const edited = change(text);
  if (edited === text) return rzdb;
  const bytes = encoder.encode(edited);
  const result = new Uint8Array(rzdb.length - (end - start) + bytes.length);
  result.set(rzdb.subarray(0, start));
  result.set(bytes, start);
  result.set(rzdb.subarray(end), start + bytes.length);
  return result;
}

const latin = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

export function projectSetting(rzdb: Uint8Array, name: string) {
  const config = rangeOf(rzdb, '/core/config');
  return config && latin(rzdb.subarray(config.start, config.end)).split('\n').find(line => line.startsWith(name + '='))?.slice(name.length + 1);
}

// rizin saves the base of a binary with the project but opens the file at its own one.
export function projectBase(rzdb: Uint8Array) {
  const base = address64(projectSetting(rzdb, 'bin.baddr'));
  return base && base !== noBase ? base : undefined;
}

// what each client sets by itself whenever it opens a project, and the name that the file has there.
const ofClient: Record<string, RegExp> = {
  '/core/config': /^(?:log\.level|cfg\.debug|io\.va|file\.(?:path|lastpath)|scr\.(?:color|color\.args|color\.bytes|prompt|utf8|utf8\.curvy|pager))=.*\n/gm,
  '/core/file': /^(?:absolute|raw|relative)=.*\n/gm,
};

// the sections without what passes. between clients leaves out what differs from one to the other without anybody's doing.
function settled(rzdb: Uint8Array, betweenClients: boolean) {
  return Array.from(sectionsOf(rzdb), ([start, end]) => {
    const section = rzdb.subarray(start, end);
    const name = latin(section.subarray(0, Math.max(0, section.indexOf(10))));
    const moving = [passing[name], betweenClients && ofClient[name]].filter(rule => rule instanceof RegExp);
    return moving.length ? encoder.encode(moving.reduce((text, rule) => text.replace(rule, ''), latin(section))) : section;
  }).filter(section => section.length);
}

export async function projectKey(rzdb: Uint8Array, betweenClients = false) {
  const hash = await crypto.subtle.digest('SHA-256', joinBytes(settled(rzdb, betweenClients)));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

// whether two projects have the same key.
export function sameProject(one: Uint8Array, other: Uint8Array, betweenClients = false) {
  const [left, right] = [one, other].map(rzdb => settled(rzdb, betweenClients));
  return left.length === right.length && left.every((section, i) => sameBytes(section, right[i]));
}
