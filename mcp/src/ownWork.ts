import { describeFunction, editFunction, type Prototype } from './analysisInspection.js';
import { decodeComments, prepareAnnotation, readHighlights } from './annotation.js';
import { readFileLinks } from './fileLinks.js';
import { functionsByHand, type ProjectText } from './functionBlocks.js';
import { address64, addressValue, mappingOf, requireAddress, visibleMapping, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { withoutWork, type ProjectFile } from './projectFiles.js';
import { rawAddress, type RawTarget } from './target.js';

type Run = (command: string) => string;

interface Place {
  address: string;
  // null outside of the file, such as in memory that starts empty.
  offset: number | null;
}

type OwnItem = Place & (
  | { kind: 'comment' | 'highlight' | 'function' | 'bookmark'; value: string }
  | { kind: 'prototype'; value: Prototype });

// what a person added to a program, on its way to another project of the same file.
export interface OwnWork {
  // where the program was. null for a raw file.
  base: string | null;
  items: OwnItem[];
}

export interface Opening {
  base?: string | null;
  target?: RawTarget;
}

interface Bookmark {
  address: Address;
  name: string;
}

// what a project of the same file starts with.
export interface Start {
  files?: ProjectFile[];
  work?: OwnWork;
  bookmarks?: Bookmark[];
}

const kinds = ['comment', 'highlight', 'function', 'prototype', 'bookmark'];
// rizin writes these for the addresses of the program, and again after it moved.
const madeByRizin = /^(?:switch table \(\d+ cases\) at 0x[0-9a-f]+|\[\d+\] \S+ section size \d+ named .*)$/;

const rows = (run: Run, command: string) => parseNativeJson(run(command)) as Record<string, unknown>[];

// a cut file has no bytes for some places, but they keep their offsets.
const linksOf = (run: Run, { target }: Opening) => readFileLinks(run, Infinity, Boolean(target));

// waiting are the notes that this project took over and has no place for yet.
export function takeWork(run: Run, project: Uint8Array, opening: Opening, bookmarks: Bookmark[] = [], waiting?: OwnWork): OwnWork {
  const { base, target } = opening;
  const links = linksOf(run, opening);
  const at = (place: unknown): Place => {
    const address = requireAddress(place);
    return { address, offset: links.offsetOf(address) };
  };
  const functions = functionsByHand(project);
  return { base: target ? null : base ?? null, items: [
    ...bookmarks.map(({ address, name }): OwnItem => ({ kind: 'bookmark', ...at(address), value: name })),
    ...(decodeComments(rows(run, 'CClj')) as { offset: Address; name: string }[]).filter(({ name }) => name && !madeByRizin.test(name))
      .map(({ offset, name }): OwnItem => ({ kind: 'comment', ...at(offset), value: name })),
    ...Array.from(readHighlights(run('ecHj')), ([address, value]): OwnItem => ({ kind: 'highlight', ...at(address), value })),
    ...functions.flatMap(({ address, name }): OwnItem[] => name ? [{ kind: 'function', ...at(address), value: name }] : []),
    ...functions.flatMap(({ address, typed }): OwnItem[] => {
      const value = typed && describeFunction(run, address)?.prototype;
      return value ? [{ kind: 'prototype', ...at(address), value }] : [];
    }),
    ...(waiting?.items ?? []).map(item => ({ ...item, address: placeOf(links, item, waiting!.base, opening) ?? item.address })),
  ] };
}

function placeOf(links: ReturnType<typeof linksOf>, item: Place, from: string | null, opening: Opening) {
  const moved = movedTo(item, from, opening);
  return moved === undefined ? item.offset === null ? null : links.addressesOf(item.offset)[0] ?? null : moved;
}

// the address of an item after the program was opened in another way. undefined when only the maps of the engine tell.
export function movedTo({ address, offset }: Place, from: string | null, { base, target }: Opening) {
  if (target) return offset === null ? null : address64(rawAddress(target, offset));
  if (from === null) return undefined;
  return base ? address64(String(BigInt.asUintN(64, BigInt(address) + BigInt(base) - BigInt(from)))) : null;
}

// bookmarks are not part of the engine, so they move before the program is open where their place is known by then.
export function startFrom(files: ProjectFile[], { base, items }: OwnWork, opening: Opening): Start {
  const bookmarks: Bookmark[] = [];
  const rest = items.filter(item => {
    const address = item.kind === 'bookmark' ? addressValue(movedTo(item, base, opening)) : null;
    if (address !== null) bookmarks.push({ address, name: item.value as string });
    return address === null;
  });
  return { files: withoutWork(files), work: rest.length ? { base, items: rest } : undefined, bookmarks };
}

// an item without its place stays for later: most functions are only there after an analysis.
export async function placeWork(run: Run, project: ProjectText, { base, items }: OwnWork, opened: Opening,
  bookmark?: (address: string, name: string) => Promise<unknown>) {
  const links = linksOf(run, opened);
  const maps = rows(run, 'omlj').filter(mappingOf);
  const comments = new Map((decodeComments(rows(run, 'CClj')) as { offset: Address; name: string }[]).map(({ offset, name }) => [addressValue(offset), name]));
  const waiting: OwnItem[] = [];
  for (const item of items) {
    const address = placeOf(links, item, base, opened);
    try {
      if (!address || !visibleMapping(maps, address)) throw new Error('This place is not in the project.');
      if (item.kind === 'prototype') await editFunction(run, project, address, { kind: 'prototype', ...item.value });
      else if (item.kind === 'bookmark') {
        if (!bookmark) throw new Error('This project has no bookmarks.');
        await bookmark(address, item.value);
      } else if (comments.get(addressValue(address)) !== item.value) {
        prepareAnnotation(run, { kind: item.kind, address, value: item.value }).apply();
      }
    } catch {
      waiting.push(item);
    }
  }
  return { placed: items.length - waiting.length, waiting: waiting.length ? { base, items: waiting } : undefined };
}

// for work that was read from a project.
export function checkWork(value: unknown): OwnWork | undefined {
  if (value === undefined) return undefined;
  const { base, items } = value as OwnWork;
  const place = (at: unknown) => typeof at === 'string' && address64(at) === at;
  if ((base !== null && !place(base)) || !Array.isArray(items) || !items.every(({ kind, address, offset, value: content }) =>
    kinds.includes(kind) && place(address) && (offset === null || Number.isSafeInteger(offset)) &&
    (kind === 'prototype' ? typeof content?.returns === 'string' && Array.isArray(content.parameters) : typeof content === 'string'))) {
    throw new Error('Invalid notes of another project.');
  }
  return { base, items };
}
