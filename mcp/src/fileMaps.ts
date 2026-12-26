import { OutputTooLarge, statements } from './command.js';
import { address64, mappingOf } from './location.js';
import { parseNativeJson } from './nativeJson.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

// a range of a file in memory. the last one of a list is on top.
export interface FileMap {
  // of a view that rizin makes itself. the opened file has none.
  fd?: number;
  offset: number;
  address: string;
  size: number;
  perm: string;
  name?: string;
}

export interface OpenMap extends FileMap {
  id: number;
}

// what was mapped, put on top or removed since the file was opened. the project text of rizin has no place for it.
export interface MapChanges {
  front: FileMap[];
  removed: FileMap[];
}

export type MapEdit = { kind: 'add'; offset: number; address: string; size: number } | { kind: 'show' | 'remove'; id: number };

const hex = (value: number) => '0x' + value.toString(16);
const safeName = /^[\w.+-]{1,64}$/;
// each one takes a command when the project is opened.
const mostChanges = 65536;
// without the permissions: unlocking a file changes them for every range.
const keyOf = ({ fd, offset, address, size, name }: FileMap) => [fd, offset, address, size, name].join(' ');

export function mapFile(run: Run, { offset, address, size, perm = 'r-x', name = '' }: Pick<FileMap, 'offset' | 'address' | 'size'> & Partial<FileMap>) {
  const { fd, writable } = openedFile(run);
  run(`om ${fd} ${address} ${hex(size)} ${hex(offset)} ${writable ? perm[0] + 'w' + perm[2] : perm} ${name}`);
}

const openedFile = (run: Run) => (parseNativeJson(run('olj')) as { fd: number; writable: boolean }[])[0];

export function readMaps(run: Run): OpenMap[] {
  const opened = openedFile(run)?.fd;
  return (parseNativeJson(run('omlj')) as Record<string, unknown>[]).flatMap(row => {
    const map = mappingOf(row);
    if (!map) return [];
    return [{
      id: Number(row.map), fd: map.fd === opened ? undefined : map.fd, offset: Number(map.delta ?? 0), address: map.from,
      // writing is a mode of the session.
      size: Number(BigInt(map.to) - BigInt(map.from)), perm: map.perm.replace('w', '-'), name: safeName.test(map.name) ? map.name : undefined,
    }];
  });
}

// undefined when there are too many for one answer.
export function knownMaps(run: Run) {
  try {
    return readMaps(run);
  } catch (error) {
    if (error instanceof OutputTooLarge) return undefined;
    throw error;
  }
}

// a map of another file can't come back, because the project does not hold that file.
const returns = (map: FileMap, opened: Set<string>) => opened.has(keyOf(map)) || (map.fd === undefined && Number.isSafeInteger(map.offset + map.size));

// memory of the emulation under the name that `aeim` gives it. it is made anew with each `aeim`.
const emulated = ({ name, address, size }: FileMap) => name === `mem.${address}_${hex(size)}`;

// undefined when it cannot be told. a project then keeps the changes that it has.
export function mapChanges(run: Run, opened?: FileMap[]) {
  const now = opened && knownMaps(run);
  if (!now) return undefined;
  const known = opened.map(keyOf);
  const before = new Set(known);
  const kept = now.filter(map => returns(map, before));
  let place = 0;
  let same = 0;
  for (; same < kept.length; same++) {
    const next = known.indexOf(keyOf(kept[same]), place);
    if (next < 0) break;
    place = next + 1;
  }
  const present = new Set(now.map(keyOf));
  const removed = opened.filter(map => !present.has(keyOf(map)));
  const front = kept.slice(same).map(({ id: _id, ...map }): FileMap => map);
  if (Math.max(front.length, removed.length) > mostChanges) return undefined;
  return {
    changes: front.length || removed.length ? { front, removed } : undefined,
    lost: now.filter(map => !returns(map, before) && !emulated(map)).map(({ address }) => address),
  };
}

// brings the maps from any state to the one that a project was saved with.
export function restoreMaps(run: Run, opened?: FileMap[], { front, removed }: MapChanges = { front: [], removed: [] }) {
  if (!opened) return;
  const gone = new Set([...front, ...removed].map(keyOf));
  const wanted = [...opened.filter(map => !gone.has(keyOf(map))), ...front];
  const keys = new Set(wanted.map(keyOf));
  const before = new Set(opened.map(keyOf));
  const now = readMaps(run).filter(map => returns(map, before));
  for (const map of now) if (!keys.has(keyOf(map))) run('om- ' + map.id);
  const left = now.filter(map => keys.has(keyOf(map)));
  const from = wanted.findIndex((map, i) => !left[i] || keyOf(left[i]) !== keyOf(map));
  if (from < 0) return;
  for (const map of wanted.slice(from)) {
    const here = left.find(other => keyOf(other) === keyOf(map));
    if (here) run('omp ' + here.id);
    else if (map.fd === undefined) mapFile(run, map);
  }
  const mapped = new Set(readMaps(run).map(keyOf));
  const missing = wanted.find(map => !mapped.has(keyOf(map)));
  if (missing) throw new ToolError('damaged-project', `Rizin could not map the range at ${missing.address} again.`);
}

export function editMaps(run: Run, edit: MapEdit, fileSize: number): { map: FileMap } {
  const maps = readMaps(run);
  if (edit.kind === 'add') {
    const { offset, size } = edit;
    const address = address64(edit.address);
    if (!address || size < 1 || BigInt(address) + BigInt(size) > 0xffffffffffffffffn) throw new ToolError('invalid-argument', 'This range does not fit into the address space.');
    if (offset + size > fileSize) throw new ToolError('invalid-argument', `This range ends at file offset ${hex(offset + size)}, but the file ends at ${hex(fileSize)}.`);
    mapFile(run, { offset, address, size });
  } else {
    if (!maps.some(({ id }) => id === edit.id)) throw new ToolError('not-found', `There is no mapped range ${edit.id}.`);
    if (edit.kind === 'remove' && maps.length === 1) throw new ToolError('invalid-argument', 'This is the only mapped range. Map another one first.');
    run((edit.kind === 'show' ? 'omp ' : 'om- ') + edit.id);
  }
  const now = readMaps(run);
  const done = edit.kind === 'remove' ? !now.some(({ id }) => id === edit.id) : edit.kind === 'show' ? now[now.length - 1]?.id === edit.id : now.length > maps.length;
  if (!done) throw new ToolError('edit-failed', 'Rizin did not change the mapped ranges.');
  const { id: _id, ...map } = edit.kind === 'add' ? now[now.length - 1] : maps.find(({ id }) => id === edit.id)!;
  return { map };
}

// every call opens the ranges with the permissions of the file again.
export const changesRights = (command: string) => /(?:^|;)\s*omfg?\s/.test(command);
export const rightsText = 'Permissions of mapped ranges last for one call. Put what needs them behind it in the same call, with a ; between.';

// every call opens the file for writing again.
export const endsLocked = (command: string) => statements(command).filter(part => /^oo\+?$/.test(part)).pop() === 'oo';
export const lockText = 'The lock lasts for one call. Later calls can change bytes again.';

export const lostText = (at: string[]) =>
  `The project does not keep the mapped ${at.length === 1 ? 'range' : 'ranges'} at ${at.join(', ')}, because the bytes are not from the opened file.`;

// for changes that were read from a project.
export function checkMaps(value: unknown): MapChanges | undefined {
  if (value === undefined) return undefined;
  const { front, removed } = value as MapChanges;
  const valid = ({ fd, offset, address, size, perm, name }: FileMap) => (fd === undefined || Number.isSafeInteger(fd)) &&
    Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(size) && size > 0 && Number.isSafeInteger(offset + size) &&
    typeof address === 'string' && address64(address) === address && /^[r-]-[x-]$/.test(perm) && (name === undefined || safeName.test(name));
  if (![front, removed].every(list => Array.isArray(list) && list.length <= mostChanges && list.every(valid))) throw new Error('Invalid mapped ranges.');
  return { front, removed };
}
