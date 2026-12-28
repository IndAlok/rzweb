import type { FunctionEdit, FunctionEditReceipt, InstructionEdit, InstructionEditReceipt } from './analysisInspection.js';
import type { AnnotationReceipt } from './annotation.js';
import { sameBytes, type FileBytes } from './fileBytes.js';
import type { FileMap, MapEdit } from './fileMaps.js';
import type { FlagEdit } from './flags.js';
import { requireAddress, type Address } from './location.js';
import { operandText } from './operandHints.js';
import { stepsText, withDelta, type AnalysisPlan, type Step } from './passes.js';
import type { FileRole, ProjectFile } from './projectFiles.js';
import type { SignatureReceipt } from './signatures.js';
import type { RegisterReceipt } from './svd.js';
import type { SearchReceipt } from './yara.js';
import type { SettingReceipt } from './settings.js';
import type { TypedAddressReceipt } from './typedAddress.js';
import { listNames, type TypeEdit, type TypeReceipt } from './typeWorkspace.js';

// what one edit did. a line stays when the revision of its edit is gone.
export interface LogEntry {
  at: number;
  text: string;
}

const logLimit = 1000;
const lineLimit = 200;

function oneLine(text: string) {
  const letters = Array.from(text.replace(/[\s\p{Cc}]+/gu, ' ').trim());
  return letters.length > lineLimit ? letters.slice(0, lineLimit - 1).join('') + '…' : letters.join('');
}

export const isEntry = (entry: any): entry is LogEntry => Number.isSafeInteger(entry?.at) && Math.abs(entry.at) <= 8.64e15 && typeof entry.text === 'string';

// a stored list can be damaged. the rest of it stays, and the next edit can be saved.
export function soundLog(log: unknown): LogEntry[] {
  if (log === undefined) return [];
  const kept = Array.isArray(log) ? log.filter(isEntry) : [];
  return Array.isArray(log) && kept.length === log.length ? kept : [{ at: kept[0]?.at ?? Date.now(), text: 'Some lines of this list were damaged and are left out' }, ...kept];
}

export const trimLog = (log: LogEntry[]): LogEntry[] => log.slice(-logLimit).map(({ at, text }) => ({ at, text: oneLine(text) }));

export const extendLog = (log: LogEntry[] | undefined, changes: string[] = [], at: number) =>
  trimLog([...soundLog(log), ...changes.map(text => ({ at, text }))]);

export function summarize(changes: string[] = []) {
  const more = changes.length - 3;
  return changes.slice(0, 3).map(oneLine).join('; ') + (more > 0 ? ` and ${more} more` : '') || undefined;
}

export const commandChange = (command: string) => 'Command: ' + command;
export const settingChange = ({ name, previous, value }: SettingReceipt) =>
  `Setting ${name} changed from ${previous || 'nothing'} to ${value || 'nothing'}`;
export const scriptChange = (source: string) => 'Script: ' + source.trim().split('\n')[0];
export function analysisChange(steps: Step[], range?: AnalysisPlan['range']) {
  const where = range ? ` of ${requireAddress(range.from)} to ${requireAddress(range.to)}` : '';
  return `Analysis${where}: ${steps.map(({ id }) => id).join(', ')}. ${stepsText(steps)}`;
}

export function restoreChange({ reason, change }: { reason: string; change?: string }) {
  return 'Restored: ' + (change?.replace(/^Restored: /, '') ?? (reason === 'open' ? 'initial project' : 'an earlier revision'));
}

export const workChange = (placed: number, waiting: number) =>
  `${placed} ${placed === 1 ? 'note' : 'notes'} taken over from the earlier project` + (waiting ? `, ${waiting} without a place in this one yet` : '');

export function mapChange({ kind }: MapEdit, { offset, address, size, fd }: FileMap) {
  const range = fd === undefined ? `File range 0x${offset.toString(16)} to 0x${(offset + size).toString(16)}` : 'Range';
  return `${range} ${{ add: 'mapped', show: 'put on top', remove: 'no longer mapped' }[kind]} at ${address}`;
}

export const byteCount = (count: number) => count === 1 ? '1 byte' : count + ' bytes';

export function bytesChange(before: FileBytes, after: FileBytes) {
  if (before.size !== after.size) return `File size changed from ${before.size} to ${after.size} bytes`;
  let [count, first, last] = [0, 0, 0];
  for (const [at, a, b] of before.pairs(after)) {
    if (sameBytes(a, b)) continue;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      if (!count++) first = at + i;
      last = at + i;
    }
  }
  if (!count) return '';
  const at = (offset: number) => '0x' + offset.toString(16);
  return byteCount(count) + ' changed ' + (last - first + 1 === count
    ? 'at file offset ' + at(first) : `between file offsets ${at(first)} and ${at(last)}`);
}

export function annotationChange({ kind, address, previous, value }: AnnotationReceipt) {
  if (kind === 'function') return `Function ${previous} renamed to ${value}`;
  if (kind === 'highlight') return value ? `Highlight at ${address}: ${value}` : 'Highlight removed at ' + address;
  return value ? `Comment at ${address}: ${value}` : 'Comment removed at ' + address;
}

export function flagChange(space: string, edit: FlagEdit) {
  switch (edit.kind) {
    case 'add': return `Flag ${edit.name} added at ${edit.address}`;
    case 'alias': return `Flag ${edit.name} added as ${edit.expression}`;
    case 'change': {
      const { address, size, realname, comment, space: next } = edit;
      const parts = [address != null && 'address ' + address, size != null && 'size ' + size, realname != null && 'original name ' + realname,
        comment != null && (comment ? 'comment ' + comment : 'no comment'), next != null && 'space ' + next];
      return `Flag ${edit.name} changed: ` + parts.filter(Boolean).join(', ');
    }
    case 'rename': return `Flag ${edit.name} renamed to ${edit.next}`;
    case 'remove': return `Flag ${edit.name} removed`;
    case 'new-space': return `Flag space ${edit.name} added`;
    case 'rename-space': return `Flag space ${space} renamed to ${edit.name}`;
    case 'remove-space': return `Flag space ${space} removed`;
  }
}

export function typeChange(edit: TypeEdit, receipt: TypeReceipt) {
  switch (edit.kind) {
    case 'import': return 'Types imported: ' + listNames(receipt);
    case 'rename': return `Type ${edit.name} renamed to ${edit.next}`;
    case 'replace': return `Definition of ${edit.name} replaced`;
    case 'remove': return `Type ${edit.name} removed`;
  }
}

const roleNames: Record<FileRole, string> = { library: 'Library', debug: 'Debug file', source: 'Source file', data: 'Reference data', other: 'File' };

export function filesChange({ added = [], removed }: { added?: ProjectFile[]; removed?: ProjectFile }) {
  if (removed) return `${roleNames[removed.role]} ${removed.path} removed from the project`;
  if (added.length === 1) return `${roleNames[added[0].role]} ${added[0].path} attached`;
  const more = added.length - 3;
  return `${added.length.toLocaleString('en')} files attached: ${added.slice(0, 3).map(({ path }) => path).join(', ')}` +
    (more > 0 ? ` and ${more.toLocaleString('en')} more` : '');
}

export const signaturesChange = (path: string, { matches, merged }: SignatureReceipt) =>
  `Signatures of ${path} applied: ${matches.length.toLocaleString('en')} matched` + (merged ? `, ${merged.toLocaleString('en')} functions became part of one` : '');

export const registersChange = (path: string, { added }: RegisterReceipt) => `${added.toLocaleString('en')} registers of ${path} loaded`;

export const rulesChange = (path: string, { matches }: SearchReceipt) => `Searched with the rules of ${path}: ${matches.length.toLocaleString('en')} matched`;

export const typedAddressChange = ({ before, after }: TypedAddressReceipt) =>
  after ? `Type at ${after.address}: ${after.type} ${after.name}` : `Type ${before!.name} removed at ${before!.address}`;

export function functionChange(address: Address, edit: FunctionEdit, { function: fn, delta }: FunctionEditReceipt) {
  const at = requireAddress(address);
  const name = fn?.record.name;
  switch (edit.kind) {
    case 'rename-variable': return `Variable ${edit.name} of ${name} renamed to ${edit.next}`;
    case 'variable-type': return `Variable ${edit.name} of ${name} is now ${edit.type}`;
    case 'prototype': return `Prototype at ${at}: ${fn?.signature}`;
    case 'convention': return `Calling convention of ${name}: ${edit.name}`;
    case 'create': return withDelta(`Function ${name} created at ${at}`, delta);
    case 'resize': return withDelta(`Function ${name} ends at ${requireAddress(edit.end)}`, delta);
    case 'reanalyze': return withDelta(`Function ${name} analyzed again`, delta);
    case 'add-block': return withDelta(`Block ${requireAddress(edit.address)} added to ${name}`, delta);
    case 'remove-block': return withDelta(`Block ${requireAddress(edit.address)} removed from ${name}`, delta);
    case 'no-return': return withDelta(`Function ${name} marked as ${edit.value ? 'never returning' : 'returning'}`, delta);
    case 'recover-variables': return `Variables of ${name} found again`;
    case 'remove': return withDelta('Function removed at ' + at, delta);
  }
}

export function instructionChange(address: Address, edit: InstructionEdit, { overrides, delta }: InstructionEditReceipt) {
  const at = requireAddress(address);
  switch (edit.kind) {
    case 'number-base': case 'enum': case 'member':
      return `Instruction at ${at}: ${operandText(overrides.hint) || 'usual number'}`;
    case 'size': return edit.bytes ? `Instruction size at ${at}: ${edit.bytes}` : 'Instruction size hint removed at ' + at;
    case 'bits': return edit.bits ? `Decoder bits at ${at}: ${edit.bits}` : 'Decoder bits hint removed at ' + at;
    case 'target': return withDelta(edit.target ? `The ${edit.target.type} at ${at} leads to ${requireAddress(edit.target.address)}`
      : 'Branch target removed at ' + at, delta);
    case 'mark-data': return `${byteCount(edit.bytes)} marked as data at ${at}`;
    case 'mark-items': return `${edit.count} numbers of ${byteCount(edit.size)} marked at ${at}`;
    case 'mark-string': return `Text marked at ${at}: ${overrides.data.find(({ type }) => type === 'Cs')?.name}`;
    case 'mark-format': return `Record marked at ${at}: ${edit.format}`;
    case 'clear-data': return edit.bytes ? `Marks removed in ${byteCount(edit.bytes)} from ${at}` : 'Mark removed at ' + at;
  }
}
