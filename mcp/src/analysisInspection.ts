import { address64, addressValue, requireAddress, visibleMapping, type Address } from './location.js';
import { functionAt, functionVariables, type FunctionLike } from './analysisModel.js';
import { byteArray, checkFunctionName, escapedBytes, nameFunction } from './annotation.js';
import { literal, stripAnsi } from './command.js';
import { editMarks, endDataAt, marksInRange, type DataMark, type MarkEdit } from './dataMarks.js';
import { addBlock, blocksOf, countAnalysis, dropLostBlocks, everyBlock, findReferences, markNoReturn, moveEnd, ownersOf, rebuildFunctions, removeBlock,
  type NewBlock, type ProjectText } from './functionBlocks.js';
import { hasCode, instructionEffects, registerProfile, type InstructionEffects } from './instructionEffects.js';
import { mappedRange } from './mappedPage.js';
import { checkIdentifier } from './names.js';
import { list, parseNativeJson } from './nativeJson.js';
import { editOperand, shownInstruction, type Hint, type OperandEdit } from './operandHints.js';
import type { Counts, Delta } from './passes.js';
import { NoFunction, ToolError } from './toolError.js';
import { typeOver } from './typeLayout.js';
import { typeArgument } from './typeWorkspace.js';

type Run = (command: string) => string;

interface Variable {
  name: string;
  type: string;
  arg: boolean;
  storage: Record<string, unknown>;
}

export interface Prototype {
  returns: string;
  parameters: { name: string; type: string }[];
  variadic?: boolean;
}

interface FunctionRecord extends FunctionLike {
  offset: Address;
  name: string;
  size: number;
  calltype?: string;
  regvars?: Variable[];
  stackvars?: Variable[];
  maxbound?: Address;
  noreturn?: boolean;
}

export type FunctionEdit =
  | { kind: 'rename-variable'; name: string; next: string }
  | { kind: 'variable-type'; name: string; type: string }
  // without a name the function keeps its own.
  | ({ kind: 'prototype'; name?: string } & Prototype)
  | { kind: 'convention'; name: string }
  | { kind: 'create'; name: string }
  | { kind: 'resize'; end: Address }
  | { kind: 'reanalyze' }
  | ({ kind: 'add-block' } & NewBlock)
  | { kind: 'remove-block'; address: Address }
  | { kind: 'no-return'; value: boolean }
  | { kind: 'recover-variables' }
  | { kind: 'remove' };

export type InstructionEdit =
  | { kind: 'size'; bytes: number | null }
  | { kind: 'bits'; bits: 16 | 32 | 64 | null }
  | { kind: 'target'; target: { type: 'jump' | 'call'; address: Address } | null }
  | OperandEdit
  | MarkEdit;

function holdDecoderBits(run: Run) {
  // a seek can apply a bits hint and leave asm.bits changed.
  const bits = run('e asm.bits').trim();
  if (!/^\d{1,3}$/.test(bits)) throw new Error('Could not read the decoder width.');
  return () => {
    if (run('e asm.bits').trim() !== bits) run('e asm.bits=' + bits);
  };
}

function withDecoderBits<T>(run: Run, evaluate: () => T): T {
  const restore = holdDecoderBits(run);
  try {
    return evaluate();
  } finally {
    restore();
  }
}

function hintAt(run: Run, at: string) {
  const hints = list(run, 'ahl.j @ ' + at) as Hint[];
  return hints.find(hint => address64(hint.addr) === at) ?? null;
}

function decodeOverridesAt(run: Run, at: string) {
  return { address: at, instruction: shownInstruction(run, at), hint: hintAt(run, at), data: marksInRange(run, at, 1), type: typeOver(run, at) };
}

export function describeDecodeOverrides(run: Run, address: Address) {
  const at = requireAddress(address);
  return withDecoderBits(run, () => decodeOverridesAt(run, at));
}

export interface InstructionEditReceipt {
  changed: boolean;
  overrides: ReturnType<typeof decodeOverridesAt>;
  delta?: Delta;
}

export async function editInstruction(run: Run, project: ProjectText, address: Address, edit: InstructionEdit): Promise<InstructionEditReceipt> {
  const at = requireAddress(address);
  const shown = edit.kind === 'number-base' || edit.kind === 'enum' || edit.kind === 'member';
  if (edit.kind !== 'target' && !shown) return withDecoderBits(run, () => editInstructionAt(run, at, edit));
  const restore = holdDecoderBits(run);
  const receipt = shown ? await editShownNumber(run, project, at, edit) : await editTarget(run, project, at, edit.target);
  restore();
  return receipt;
}

async function editShownNumber(run: Run, project: ProjectText, at: string, edit: OperandEdit) {
  mappedRange(run, at, 1, 'r');
  const changed = await editOperand(run, project, at, edit, () => hintAt(run, at));
  return { changed, overrides: decodeOverridesAt(run, at) };
}

// rizin follows an indirect branch like a direct one once it knows the target.
async function editTarget(run: Run, project: ProjectText, at: string, target: { type: 'jump' | 'call'; address: Address } | null) {
  const suffix = ' @ ' + at;
  const next = target && { type: target.type === 'jump' ? 'jmp' : 'call', jump: requireAddress(target.address) };
  if (next && !['jump', 'call'].includes(target.type)) throw new Error('Choose a jump or a call.');
  mappedRange(run, at, 1, 'x');
  if (next) mappedRange(run, next.jump, 1, 'x');
  const before = hintAt(run, at);
  const old = address64(before?.jump);
  if (next ? before?.type === next.type && old === next.jump : before?.type == null && old == null) {
    return { changed: false, overrides: decodeOverridesAt(run, at) };
  }
  const owners = ownersOf(everyBlock(run), at);
  const owner = owners.length ? describeFunction(run, owners[0]) : null;
  const counts = countAnalysis(run);
  if (old) run('ax- ' + old + ' ' + at);
  // rizin 0.10 builds no block in marked data.
  if (next) endDataAt(run, next.jump);
  run(next ? 'aho ' + next.type + suffix + ';ahc ' + next.jump + suffix : 'aho-' + suffix + ';ahc-' + suffix);
  await rebuildFunctions(run, project, owners);
  if (next && !owners.length) findReferences(run, [[BigInt(at), BigInt(at) + 1n]]);
  const overrides = decodeOverridesAt(run, at);
  if ((overrides.hint?.type ?? null) !== (next?.type ?? null) || address64(overrides.hint?.jump) !== (next?.jump ?? null)) {
    throw new Error('Rizin did not retain the target.');
  }
  return { changed: true, overrides, delta: deltaOf(owner, owner && describeFunction(run, owner.address), counts, countAnalysis(run)) };
}

function editInstructionAt(run: Run, at: string, edit: Exclude<InstructionEdit, { kind: 'target' } | OperandEdit>) {
  const suffix = ' @ ' + at;
  if (edit.kind === 'bits' || edit.kind === 'size') {
    if (edit.kind === 'bits' && edit.bits != null && ![16, 32, 64].includes(edit.bits))
      throw new Error('Choose 16, 32 or 64 bits.');
    if (edit.kind === 'size' && edit.bytes != null && (!Number.isInteger(edit.bytes) || edit.bytes < 1 || edit.bytes > 32))
      throw new Error('Use an instruction size of 1 to 32 bytes.');
    const value = edit.kind === 'bits' ? edit.bits : edit.bytes;
    mappedRange(run, at, edit.kind === 'size' ? value ?? 1 : 1, 'x');
    const command = edit.kind === 'bits' ? 'ahb' : 'ahs';
    const before = hintAt(run, at)?.[edit.kind] ?? null;
    if (value !== before) run(command + (value == null ? '-' : ' ' + value) + suffix);
    const overrides = decodeOverridesAt(run, at);
    if ((overrides.hint?.[edit.kind] ?? null) !== value) throw new Error('Rizin did not retain the decoder hint.');
    return { changed: value !== before, overrides };
  }
  return { changed: editMarks(run, at, edit), overrides: decodeOverridesAt(run, at) };
}

export function describeInstruction(run: Run, address: Address) {
  const at = requireAddress(address);
  const command = 'aoj 1 @ ' + at;
  const rows = withDecoderBits(run, () => list(run, command));
  if (!rows.length) return null;
  const row = rows[0] as Record<string, unknown>;
  if (rows.length !== 1 || !row || addressValue(row.addr) !== addressValue(address) || typeof row.bytes !== 'string') {
    throw new Error('Rizin returned an unexpected instruction address or payload.');
  }
  const effects: InstructionEffects | { missing: string } = instructionEffects(row, registerProfile(run))
    ?? { missing: hasCode(run) ? 'Rizin has no model of this instruction.' : 'Not available for this architecture.' };
  return { command, address: at, record: row, effects };
}

// newer engines color it and add argument places, as in `int main(int argc @ rdi)`.
export const plainSignature = (text: string) => stripAnsi(text).trim().replace(/ @ (?:stack [+-] 0x[\da-f]+|\w+)(?=[,)])/g, '');

// afsj loses the types of functions with debug info and saves a prototype while reading.
function readPrototype(run: Run, fn: FunctionRecord): Prototype | null {
  const shown = plainSignature(run('afs @ ' + requireAddress(fn.offset)));
  const stored = (name: string) => {
    const text = run('tfj ' + literal(name));
    const record = text.trim() ? parseNativeJson(text) as { ret?: string; args: Prototype['parameters'] } : null;
    return record && { returns: (record.ret || 'void').replace(inside, '$1$2'), parameters: record.args.map(({ name, type }) => ({ name, type: type.trim() })),
      ...(/\.\.\.\);?\s*$/.test(stripAnsi(run('tf ' + literal(name)))) && { variadic: true }) };
  };
  const debugName = /^dbg\.(.+)$/.exec(fn.name)?.[1];
  const exact = stored(fn.name) ?? (debugName ? stored(debugName) : null);
  if (exact) return exact;
  const short = fn.name.split('.').pop()!;
  if (/^\w+$/.test(short) && stripAnsi(run('tf ' + short)).trim() === shown) return stored(short);
  // rizin built this signature from the variables, so the text has them in order.
  const start = shown.indexOf(fn.name + '(');
  if (start < 0) return null;
  const position = ({ name }: Variable) => shown.slice(start + fn.name.length)
    .search(new RegExp((/^\w/.test(name) ? '\\b' : '') + name.replace(/[^\w ]/g, '\\$&') + '\\)?[,()]'));
  const parameters = functionVariables(fn).filter(item => item.arg && position(item) >= 0)
    .sort((a, b) => position(a) - position(b)).map(({ name, type }) => ({ name, type }));
  return { returns: shown.slice(0, start).trim() || 'void', parameters };
}

// a signature set by hand is stored under the full name. the record keeps the one of the debug information.
export function signatureOf(run: Run, { name = '', signature }: FunctionLike) {
  return (name && stripAnsi(run('tf ' + literal(name))).trim()) || signature;
}

export function describeFunction(run: Run, address: Address) {
  const command = 'afij @ ' + requireAddress(address);
  const read = () => withDecoderBits(run, () => functionAt(report => list(run, report), address)) as FunctionRecord | undefined;
  let fn = read();
  if (!fn) return null;
  const at = requireAddress(fn.offset);
  // rizin adds to the argument count on every query, pushing stack arguments further back.
  // while the count is low, one can replace a register argument.
  if ([fn.regvars, fn.stackvars].every(vars => vars?.some(({ arg }) => arg))) {
    run('afs @@= ' + Array(16).fill(at).join(' '));
    fn = read()!;
  }
  const blocks = blocksOf(run, at).map(({ addr, size, jump, fail }) => ({ address: requireAddress(addr), size,
    ...(jump != null && { jump: requireAddress(jump) }), ...(fail != null && { fail: requireAddress(fail) }) }));
  return { address: at, command, signature: signatureOf(run, fn), record: fn,
    variables: functionVariables(fn), prototype: readPrototype(run, fn), blocks };
}

interface StringRecord {
  vaddr: Address;
  paddr?: number;
  section: string;
  type: string;
  string: string;
}

// the strings that start where a function's data references point.
export function referencedStrings(run: Run, fn: FunctionLike, raw: boolean): StringRecord[] {
  const targets = [...new Set(fn.datarefs?.flatMap(ref => address64(typeof ref === 'object' ? ref.to ?? ref.addr : ref) ?? []))];
  if (!targets.length) return [];
  const each = (command: string) => run(command + ' @@= ' + targets.join(' ')).split('\n');
  if (raw) {
    // rizin lists the strings of a raw file by offset, and finds some in code.
    const maps = list(run, 'omlj');
    const code = each('%v $FS');
    const strings = new Map((list(run, 'izzj') as StringRecord[]).map(row => [row.paddr, row]));
    return targets.flatMap((at, i) => {
      const map = code[i] === '0x0' ? visibleMapping(maps, at)?.map : undefined;
      const row = map?.delta && strings.get(Number(BigInt(at) - BigInt(map.from) + BigInt(map.delta)));
      return row ? [{ ...row, vaddr: addressValue(at)! }] : [];
    });
  }
  const notes = each('Cs.j').flatMap((note, i) => note ? [{ at: targets[i], ...parseNativeJson(note) }] : []);
  // a note can sit on a pointer to a string, and its text can be cut or be a flag name with underscores.
  // so read the string at the address and keep it if it starts the same. both are utf-8 bytes.
  const plain = (text: string) => text.replace(/\\[abfnrtv]/g, '__').replace(/\W/g, '_');
  return notes.flatMap(({ at, name, enc }) => {
    const place = enc + ' null @!8192 @ ' + at;
    const bytes = escapedBytes(run('ps ' + place).slice(0, -1));
    if (!new RegExp('^_*' + plain(atob(name).slice(0, 64))).test(plain(bytes))) return [];
    // a string ends where rizin's scan ends it, not always at a zero.
    const [string] = /^(?:[\x07-\r\x1b]|[^\p{C}\ufffd]){0,2047}/u.exec(new TextDecoder().decode(byteArray(bytes)))!;
    const { section } = parseNativeJson(run('psj ' + place));
    return [{ vaddr: addressValue(at)!, section, type: enc, string }];
  });
}

function symbol(input: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,119}$/.test(input)) throw new Error('Enter a C identifier.');
  return input;
}

// a pointer to a function or an array has its name inside: int (*name)(char *), int (*name)[3].
const inside = /^([\w\s*]+\(\s*\*\s*)\w*(\s*\)\s*(?:\([\w\s*,.()[\]]*\)|(?:\[\d+\]\s*)+))$/;

// one spelling for equal types. rizin names unnamed callback arguments and drops a lone void.
function canonicalType(type: string) {
  return type.trim().replace(/\s+/g, ' ').replace(/ *([*[,]) */g, '$1').replace(inside, '$1$2').replace(/ ?\barg\d+(?=[,)])/g, '')
    .replace(/\( ?void ?\)/g, '()');
}

// rizin drops const from names that a typedef made, and adds the struct that a name was typed without.
export const looseType = (type: string) => canonicalType(type.replace(/\b(?:const|struct|union|enum)\b\s*/g, ''));

export function requireKnown(asked: string, stored?: string) {
  if (stored?.includes('unknown_t') && !asked.includes('unknown_t'))
    throw new Error('Rizin does not know the type ' + asked + '. Import its declaration first.');
}

const namedInside = (type: string) => type.length <= 512 && inside.test(type.trim());

function declare(type: string, name: string) {
  const text = type.trim().replace(/\s+/g, ' ');
  if (namedInside(type)) return text.replace(inside, '$1' + name + '$2');
  typeArgument(text);
  return text.replace(/ ?((?:\[\d+\] ?)*)$/, ' ' + name + '$1');
}

export const variableType = (type: string, name: string) => namedInside(type) ? JSON.stringify(declare(type, name)) : typeArgument(type);

function samePrototype(a: Prototype | null, b: Prototype, exact = false) {
  const plain = ({ returns, parameters, variadic }: Prototype) => JSON.stringify([Boolean(variadic),
    ...[{ name: '', type: returns }, ...parameters].map(({ name, type }) => [name, (exact ? canonicalType : looseType)(type)])]);
  return a != null && plain(a) === plain(b);
}

type FunctionInfo = NonNullable<ReturnType<typeof describeFunction>>;

function variableStorage(variable: Variable) {
  return JSON.stringify([variable.arg, variable.storage]);
}

function recoverVariables(run: Run, fn: FunctionInfo) {
  if (!Number.isSafeInteger(fn.record.size) || fn.record.size < 1 || fn.record.size > 65536)
    throw new Error('Variable recovery supports functions up to 65,536 bytes.');
  const suffix = ' @ ' + fn.address;
  if (run('afvll' + suffix).includes('origin=DWARF')) {
    throw new Error('The variables of this function come from debug information. Rizin would discard them to find variables again.');
  }
  run('afva' + suffix);
  const recovered = describeFunction(run, fn.address);
  if (!recovered) throw new Error('Rizin did not return the analyzed function.');
  const rows = fn.variables.map(variable => ({ variable, match: recovered.variables.find(entry => variableStorage(entry) === variableStorage(variable)) }));
  const found = recovered.variables.find(({ name }) => fn.variables.some(variable => variable.name === name && !rows.some(({ match }) => match?.name === name)));
  if (found) throw new Error('Rizin finds a new variable named ' + found.name + '. Rename yours first.');
  // names may have swapped places, so free each one before giving it again.
  const other = (row: typeof rows[number]) => row.match && row.match.name !== row.variable.name;
  rows.filter(other).forEach(({ match }, i) => run('afvn rzweb_' + i + ' ' + symbol(match!.name) + suffix));
  rows.filter(other).forEach(({ variable }, i) => run('afvn ' + symbol(variable.name) + ' rzweb_' + i + suffix));
  for (const { variable, match } of rows) {
    if (!match) {
      // rizin drops what the code never reads, such as an argument of the prototype.
      const { type, reg, stack } = variable.storage;
      if (type !== 'reg' && type !== 'stack') throw new Error('Rizin does not find the variable ' + variable.name + ' again, so nothing was changed.');
      run((type === 'reg' ? 'afvr ' + reg : 'afvs ' + stack) + ' ' + symbol(variable.name) + ' ' + variableType(variable.type, variable.name) + suffix);
      continue;
    }
    if (canonicalType(match.type) !== canonicalType(variable.type)) {
      run('afvt ' + symbol(variable.name) + ' ' + variableType(variable.type, variable.name) + suffix);
    }
  }
  const after = describeFunction(run, fn.address);
  if (!after || fn.variables.some(variable => !after.variables.some(candidate =>
    variableStorage(candidate) === variableStorage(variable) && candidate.name === variable.name &&
    canonicalType(candidate.type) === canonicalType(variable.type)))) {
    throw new Error('Rizin did not retain all existing variable annotations.');
  }
  return { changed: true, function: after };
}

async function resizeFunction(run: Run, project: ProjectText, fn: FunctionInfo, limit: Address) {
  const end = requireAddress(limit);
  const first = BigInt(fn.address);
  const last = BigInt(end);
  const length = last - first;
  if (length < 1n || length > 65536n) throw new Error('Use an exclusive end within 65,536 bytes of the function start.');
  mappedRange(run, fn.address, Number(length), 'x');
  const functions = list(run, 'aflj') as FunctionRecord[];
  if (functions.some(candidate => {
    const start = address64(candidate.offset);
    return start && BigInt(start) > first && BigInt(start) < last;
  })) throw new Error('The requested range includes the start of another function.');
  const earlier = fn.blocks.map(block => requireAddress(block.address)).filter(at => BigInt(at) < first);
  if (earlier.length) {
    throw new Error('This function also has the ' + (earlier.length > 1 ? 'blocks' : 'block') + ' at ' + earlier.join(', ') +
      ' before its start, which no end can cut off. Remove ' + (earlier.length > 1 ? 'them' : 'it') + ' first. If it is a function of its own, create that afterwards.');
  }
  await moveEnd(run, project, fn.address, requireAddress(fn.record.maxbound), last);
  const functionInfo = describeFunction(run, fn.address);
  const reached = BigInt(address64(functionInfo?.record.maxbound) ?? 0);
  // a shorter function needs no code right before its new end.
  const ends = reached === last || reached < last && last < BigInt(requireAddress(fn.record.maxbound));
  if (!functionInfo || functionInfo.record.name !== fn.record.name ||
      functionInfo.record.signature !== fn.record.signature || !ends ||
      JSON.stringify(functionInfo.variables) !== JSON.stringify(fn.variables)) {
    throw new Error('Rizin could not establish the requested boundary and retain function annotations.');
  }
  if (!functionInfo.blocks.length || functionInfo.blocks.some(block => {
    const start = BigInt(block.address);
    return !Number.isSafeInteger(block.size) || block.size < 1 || start < first || start + BigInt(block.size) > last;
  })) throw new Error('Rizin returned blocks outside the requested range.');
  return compared(fn, functionInfo);
}

const compared = (before: FunctionInfo, after: FunctionInfo) =>
  ({ changed: JSON.stringify(before) !== JSON.stringify(after), function: after });

const deltaOf = (before: FunctionInfo | null, after: FunctionInfo | null, old: Counts, now: Counts): Delta => ({
  beforeBlocks: before?.blocks.length ?? 0, afterBlocks: after?.blocks.length ?? 0,
  beforeBytes: before?.record.size ?? 0, afterBytes: after?.record.size ?? 0,
  beforeFunctions: old.functions, afterFunctions: now.functions,
  beforeReferences: old.references, afterReferences: now.references,
});

export interface FunctionEditReceipt {
  changed: boolean;
  function: FunctionInfo | null;
  delta?: Delta;
}

export async function editFunction(run: Run, project: ProjectText, input: Address, change: FunctionEdit): Promise<FunctionEditReceipt> {
  const at = requireAddress(input);
  const restore = holdDecoderBits(run);
  const before = describeFunction(run, at);
  const counts = countAnalysis(run);
  const receipt = await editFunctionAt(run, project, at, change, before);
  const delta = receipt.changed ? deltaOf(before?.address === at ? before : null, receipt.function, counts, countAnalysis(run)) : undefined;
  restore();
  return { ...receipt, delta };
}

export function removeFunction(run: Run, at: string) {
  withDecoderBits(run, () => {
    // af- also deletes all notes between the first and last block, even of other functions.
    // without blocks it finds none, so type marks and rizin's flag are removed one by one.
    const suffix = ' @ ' + at;
    const fn = describeFunction(run, at);
    const blocks = list(run, 'afbj' + suffix) as Array<{ addr: Address; size: number }>;
    const marks = (list(run, 'Ctlj') as DataMark[]).filter(({ offset }) => blocks.some(block => {
      const start = BigInt(requireAddress(block.addr));
      return BigInt(requireAddress(offset)) >= start && BigInt(requireAddress(offset)) < start + BigInt(block.size);
    })).map(mark => requireAddress(mark.offset));
    run('afb-*' + suffix);
    run('af-' + suffix);
    for (let i = 0; i < marks.length; i += 500) run('Ct- @@= ' + marks.slice(i, i + 500).join(' '));
    if (fn && /^fcn\.[0-9a-f]+$/.test(fn.record.name)) run('f- ' + fn.record.name);
    if (describeFunction(run, at)?.address === at) throw new Error('Rizin did not remove the function.');
  });
}

async function editFunctionAt(run: Run, project: ProjectText, at: string, change: FunctionEdit, before: FunctionInfo | null): Promise<FunctionEditReceipt> {
  const suffix = ' @ ' + at;
  const verify = () => describeFunction(run, at);
  if (change.kind === 'create') {
    if (before) throw new Error('This address belongs to an analyzed function.');
    mappedRange(run, at, 1, 'x');
    await dropLostBlocks(run, project);
    nameFunction(run, at, change.name, 'af ' + literal(checkFunctionName(change.name)) + suffix);
    const after = verify();
    if (after?.address !== at || after.record.name !== change.name || after.record.size <= 0) {
      throw new Error('Rizin did not create a nonempty function at this address.');
    }
    return { changed: true, function: after };
  }
  if (!before || before.address !== at) throw new NoFunction('Select the start of an analyzed function.');
  if (change.kind === 'recover-variables') return recoverVariables(run, before);
  if (change.kind === 'resize') return resizeFunction(run, project, before, change.end);
  if (change.kind === 'reanalyze' || change.kind === 'add-block' || change.kind === 'remove-block') {
    if (change.kind === 'reanalyze') await rebuildFunctions(run, project, [at]);
    else if (change.kind === 'remove-block') await removeBlock(run, project, at, change.address);
    else {
      mappedRange(run, requireAddress(change.address), change.size, 'x');
      await addBlock(run, project, at, change);
    }
    const after = verify();
    if (after?.address !== at) throw new Error('Rizin did not return the changed function.');
    return compared(before, after);
  }
  if (change.kind === 'no-return') {
    if (Boolean(before.record.noreturn) === change.value) return { changed: false, function: before };
    await markNoReturn(run, project, at, change.value);
    const after = verify();
    if (Boolean(after?.record.noreturn) !== change.value) throw new Error('Rizin did not retain this mark.');
    return { changed: true, function: after };
  }
  if (change.kind === 'remove') {
    removeFunction(run, at);
    return { changed: true, function: null };
  }
  if (change.kind === 'prototype') {
    if (!Array.isArray(change.parameters) || change.parameters.length > 16) throw new Error('Use up to 16 parameters.');
    const own = before.record.name;
    const name = change.name ?? own;
    if (name !== own) {
      checkIdentifier(name);
      // a signature is stored under its name, and a function such as dbg.sum shows the one of sum.
      const other = (list(run, 'aflj') as FunctionRecord[]).find(fn => address64(fn.offset) !== at &&
        fn.name.split('.').pop() === name && !run('tf ' + literal(fn.name)).trim());
      if (other) throw new Error(other.name + ' shows the signature named ' + name + '. Choose another name.');
    }
    if (change.returns.trim().endsWith(']') && !namedInside(change.returns)) throw new Error('A function returns no array. Use a pointer, such as char *.');
    const names = new Set<string>();
    const known = new Set(before.prototype?.parameters.map(param => param.name));
    const params = change.parameters.map(param => {
      const arg = known.has(param.name) ? symbol(param.name) : checkIdentifier(param.name);
      if (names.has(arg)) throw new Error('Each argument needs a unique name.');
      names.add(arg);
      return declare(param.type, arg);
    });
    if (change.variadic) {
      if (!params.length) throw new Error('A function with more arguments (...) needs a named one first.');
      params.push('...');
    }
    if (name === own && samePrototype(before.prototype, change, true)) return { changed: false, function: before };
    // rizin ends a name at its first bracket, so a c++ function gets its own name back afterwards.
    const plain = /^[\w.:]+$/.test(name);
    const written = plain ? name : 'rzweb.prototype';
    nameFunction(run, at, written, 'afs ' + JSON.stringify(declare(change.returns, written + '(' + (params.join(', ') || 'void') + ')')) + suffix);
    if (!plain) {
      run('afn ' + literal(name) + suffix);
      run('tf- ' + written);
      run('f- ' + written);
    }
    // a new prototype drops the noreturn mark.
    if (before.record.noreturn) run('tn ' + at);
    const after = verify();
    requireKnown(change.returns, after?.prototype?.returns);
    change.parameters.forEach(({ type }, i) => requireKnown(type, after?.prototype?.parameters[i]?.type));
    if (after?.record.name !== name || !samePrototype(after.prototype, change)) {
      throw new Error('The saved Rizin signature did not match the requested prototype.');
    }
    return { changed: true, function: after };
  }
  if (change.kind === 'convention') {
    const convention = change.name;
    if (!/^[\w-]+$/.test(convention) || !(list(run, 'tccj') as Array<{ name?: string }>).some(row => row?.name === convention)) {
      throw new Error('Unknown calling convention. Use a name from the Calling conventions table.');
    }
    run('afc ' + convention + suffix);
    const after = verify();
    if (after?.record.calltype !== convention) throw new Error('Rizin did not apply this calling convention.');
    return { changed: before.record.calltype !== convention, function: after };
  }
  if (change.kind !== 'rename-variable' && change.kind !== 'variable-type') throw new Error('Unknown function edit.');
  const name = symbol(change.name);
  const variable = before.variables.find(entry => entry.name === name);
  if (!variable) throw new Error('The variable no longer exists.');
  const next = change.kind === 'rename-variable' ? checkIdentifier(change.next) : name;
  if (next !== name && before.variables.some(entry => entry.name === next)) {
    throw new ToolError('invalid-name', 'A variable already uses that name. Choose another one.');
  }
  const expected = change.kind === 'variable-type' ? change.type : variable.type;
  if (change.kind === 'rename-variable') run('afvn ' + next + ' ' + name + suffix);
  else if (canonicalType(expected) === canonicalType(variable.type)) return { changed: false, function: before };
  else run('afvt ' + name + ' ' + variableType(expected, name) + suffix);
  const after = verify();
  const updated = after?.variables.find(entry => entry.name === next);
  requireKnown(expected, updated?.type);
  if (!updated || looseType(updated.type) !== looseType(expected) || updated.arg !== variable.arg ||
      JSON.stringify(updated.storage) !== JSON.stringify(variable.storage)) {
    throw new Error('Rizin did not retain this variable edit.');
  }
  return { changed: name !== next || updated.type !== variable.type, function: after };
}
