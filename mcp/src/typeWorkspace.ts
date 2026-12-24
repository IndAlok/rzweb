import { literal } from './command.js';
import { blankComments, joinHeaders, type HeaderFile } from './headerText.js';
import { ToolError } from './toolError.js';
import { requireAddress, requireMapped, type Address } from './location.js';
import type { ProjectText } from './functionBlocks.js';
import { parseNativeJson } from './nativeJson.js';
import { editSection } from './revision.js';
import { spellings, typeReader, type TypeLayout, type TypeMember, type TypeValue } from './typeLayout.js';

type Command = (command: string) => string;
type RecordValue = Record<string, unknown>;

export const headerStatusPatch = 'patches/rizin-0.9.1-header-status.patch';
export const headerByteLimit = 64 * 1024;
export type TypeCategory = 'type' | 'callable' | 'convention';
// confirm accepts that everything using the type changes with it.
export type TypeEdit =
  // one text, or files that include each other.
  | { kind: 'import'; source?: string; files?: HeaderFile[] }
  | { kind: 'rename'; name: string; next: string; confirm?: boolean }
  // everything that uses the type gets its new definition.
  | { kind: 'replace'; name: string; source: string; confirm?: boolean }
  | { kind: 'remove'; name: string; confirm?: boolean };

interface Definition {
  name: string;
  type?: string;
  ret?: string;
  members?: Record<string, string>;
  args?: { type: string }[];
  [key: string]: unknown;
}

const kinds = ['types', 'callables', 'functions', 'globals'] as const;
type Names = Record<typeof kinds[number], string[]>;
type Definitions = Record<typeof kinds[number], Map<string, Definition>>;

export interface TypeReceipt extends Names {
  changed: boolean;
  // nothing was changed. the names use the type.
  needsConfirm?: boolean;
  // system headers that an import did without.
  left_out?: string[];
}

const colorCodes = new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g');
const displayText = (text: string) => text.replace(colorCodes, '');

function object(value: unknown): value is RecordValue {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function readObject(run: Command, command: string, absent = 'Rizin returned no record for ' + command): RecordValue {
  const text = run(command);
  const result: unknown = text.trim() ? parseNativeJson(text) : null;
  if (!object(result)) throw new ToolError('not-found', absent);
  return result;
}

// one type and one prototype that only this set of databases defines.
const databaseNames: Record<string, [type: string, callable: string]> = {
  libc: ['tm', 'strtod'],
  linux: ['sigval', '__cxa_throw'],
  macos: ['NSString', '__assert_rtn'],
  windows: ['_SYSTEMTIME', 'CreateThread'],
  android: ['androidLogPriority', '__android_log_print'],
};

// rizin reports nothing when a type database fails to load. shipped is the list from the runtime's manifest.
export function checkTypeDatabases(run: Command, shipped: string[] = []) {
  const os = run('e asm.os').trim().replace('darwin', 'macos');
  const wanted = ['libc', os].flatMap(set => databaseNames[set]?.map((name, i) => i
    ? ['tfj ' + name, 'functions-' + set] : ['tj ' + name, 'types-' + set]) ?? []);
  const missing = [['tj bool', 'types-atomic'], ...wanted]
    .filter(([command, name]) => shipped.includes('types/' + name + '.sdb') && !run(command).trim());
  if (missing.length) {
    throw new Error('Rizin could not load its type databases (' + missing.map(row => row[1]).join(', ') +
      '). Restart RzWeb and open the file again.');
  }
}

// the type a type string such as "const struct point *" or "struct Ring<int, 8> (*)[3]" is made of.
export function namedType(text: string) {
  const name = text.replace(/^(?:const )?(?:(?:struct|union|enum) )?/, '')
    .replace(/(?: |\*|\bconst|\[\d*\]|\(\*+\)(?=\[))+$/, '');
  // a parenthesis outside of a template belongs to a function.
  return /^(?:void|unknown_t)?$| \(/.test(name.replace(/<.*>/, '')) ? undefined : name;
}

function identifier(value: string) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,119}$/.test(value)) throw new ToolError('invalid-argument', 'Enter a C identifier.');
  return value;
}

// a type for a variable or an argument. arrays may follow it, but no function gives one back.
export function typeArgument(value: string, arrays = false) {
  const type = value.trim();
  if (type.length > 128 || !/^[a-zA-Z_]\w*(?:[ \t]+\w+|[ \t]*\*)*$/.test(arrays ? type.replace(/(?:[ \t]*\[[1-9]\d{0,6}\])+$/, '') : type)) {
    throw new ToolError('invalid-argument', arrays
      ? 'Enter a named C type, optionally with qualifiers, pointer levels or array sizes, such as char [16].'
      : 'Enter a named C type, optionally with qualifiers or pointer levels.');
  }
  return JSON.stringify(type);
}

function readList(run: Command, command: string): RecordValue[] {
  const result: unknown = parseNativeJson(run(command));
  if (!Array.isArray(result) || result.some(row => !object(row))) {
    throw new Error('Invalid native ' + command + ' report.');
  }
  return result;
}


export interface TypeInfo {
  category: TypeCategory;
  name: string;
  command: string;
  record: RecordValue;
  members?: RecordValue;
  layout?: TypeMember[];
  size?: number | null;
  align?: number;
  offsets?: TypeLayout['offsets'];
  target?: string;
  declaration?: string;
  address?: string;
  overlay?: string;
  values?: TypeValue[];
}

export function inspectType(run: Command, category: TypeCategory, name: string, input?: Address, project?: () => string): TypeInfo {
  if (category === 'convention') {
    if (input != null) throw new ToolError('invalid-argument', 'A calling convention has no memory layout.');
    const command = 'tccj';
    // The selected-convention JSON mode in 0.9.1 emits an invalid array.
    const record = readList(run, command).find(row => row.name === name);
    if (!record) throw new ToolError('not-found', 'Unknown calling convention.');
    return { category, name, command, record };
  }
  if (category === 'callable') {
    if (input != null) throw new ToolError('invalid-argument', 'A prototype has no memory layout.');
    const command = 'tfj ' + literal(name);
    return { category, name, command, record: readObject(run, command, 'Unknown prototype.') };
  }
  if (category !== 'type') throw new Error('Unknown type category.');
  const argument = literal(name);
  const command = 'tj ' + argument;
  const text = run(command);
  if (!text.trim()) {
    const named = namedType(name);
    if (named && named !== name) return inspectType(run, category, named, input, project);
    const listed = readList(run, 'tj').some(row => row.type === name);
    throw new ToolError('not-found', listed ? 'Rizin has no record for this type.' : 'Unknown type.');
  }
  const record: unknown = parseNativeJson(text);
  if (!object(record) || record.name !== name) throw new Error('Rizin did not return the selected type.');
  const report = record.kind === 'struct' ? 'tsj' : record.kind === 'union' ? 'tuj' :
    record.kind === 'enum' ? 'tej' : null;
  const members = report ? readObject(run, report + ' ' + argument) : undefined;
  const reader = typeReader(run, project);
  const placed = reader.layoutOf(name);
  const target = record.kind === 'typedef' ? String(readObject(run, 'ttj ' + argument).type) : undefined;
  // tc prints only the name of a typedef, and ttc puts it behind the sizes of an array.
  const declaration = record.kind === 'atomic' ? undefined : displayText(run((target ? 'ttc ' : 'tc ') + argument))
    .replace(/^typedef (.*?) ?((?:\[\d+\])+) (\w+);$/m, 'typedef $1 $3$2;');
  const type: TypeInfo = {
    category, name, command, record, members, layout: placed?.members, size: placed?.size, align: placed?.align,
    offsets: placed?.offsets, target, declaration,
  };
  if (input == null) return type;

  const address = requireAddress(input);
  const size = placed ? placed.size : typeof record.size === 'number' ? Math.ceil(record.size / 8) : null;
  if (!size || !Number.isSafeInteger(size) || size < 0 || size > 4096) {
    throw new ToolError('invalid-argument', 'This type needs a known layout of at most 4 KiB for a memory preview.');
  }
  requireMapped(readList(run, 'omlj'), address, size, 'r');
  if (placed) {
    const bytes = run('p8 ' + size + ' @ ' + address).match(/[0-9a-f]{2}/g) ?? [];
    return { ...type, address, values: reader.values(name, Uint8Array.from(bytes, byte => parseInt(byte, 16))) };
  }
  // the address argument of tp takes zero for the name of a variable, a seek does not.
  const overlay = displayText(run('tp ' + argument + ' @ ' + address));
  if (!overlay.trim()) throw new Error('Rizin returned no formatted data for this type.');
  return { ...type, address, overlay };
}

function headerBytes(source: string) {
  const code = blankComments(source);
  if (!code.trim() || source.includes('\0')) throw new Error('Enter C declarations without NUL.');
  const encoder = new TextEncoder();
  const bytes = encoder.encode(source);
  if (bytes.length > headerByteLimit) throw new Error('The C header exceeds 64 KiB.');
  if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== source)
    throw new Error('The C header must contain valid Unicode.');
  return encoder.encode(code.replace(/\b(?:unsigned|signed|short|long|int|char|double)\b(?:\s+(?:unsigned|signed|short|long|int|char|double)\b)*/g, words => {
    const name = spellings[words.split(/\s+/).join(' ')];
    return name ? name + words.replace(/[^\n]/g, '') : words;
  }));
}

function readDefinitions(run: Command): Definitions {
  const layouts = new Map(['tsj', 'tuj', 'tej', 'ttj'].flatMap(report => readList(run, report)).map(row => [row.name, row]));
  const index = (rows: RecordValue[]) => new Map(rows.map(row => {
    if (typeof row.name !== 'string') throw new Error('Missing native type name.');
    return [row.name, row as Definition];
  }));
  return {
    types: index(readList(run, 'tj').map(({ type, ...row }) => ({ ...row, ...layouts.get(type), name: type }))),
    callables: index(readList(run, 'tfj')),
    // the types of each function's variables, as "name: type,type".
    functions: index(run('tx').split('\n').filter(Boolean).map(line => {
      const end = line.lastIndexOf(': ');
      return { name: line.slice(0, end), type: line.slice(end + 2) };
    })),
    globals: index(readList(run, 'avglj').map(({ name, type }) => ({ name, type }))),
  };
}

const eachKind = (names: (kind: typeof kinds[number]) => string[]) =>
  Object.fromEntries(kinds.map(kind => [kind, names(kind).sort()])) as Names;

function findUsers(definitions: Definitions, name: string) {
  const escaped = name.replace(/[^\w ]/g, '\\$&');
  const uses = new RegExp('(?:^|[(,] ?|\\b(?:const|struct|union|enum) )' + escaped + '(?=$|[ *[(),])', 'm');
  return eachKind(kind => [...definitions[kind].values()].filter(({ type, ret, members, args }) =>
    uses.test([type, ret, ...Object.values(members ?? {}), ...(args ?? []).map(arg => arg.type)].join('\n')))
    .map(row => row.name).filter(user => kind !== 'types' || user !== name));
}

function compareDefinitions(before: Definitions, after: Definitions): TypeReceipt {
  const names = eachKind(kind => [...new Set([...before[kind].keys(), ...after[kind].keys()])]
    .filter(name => JSON.stringify(before[kind].get(name)) !== JSON.stringify(after[kind].get(name))));
  return { changed: kinds.some(kind => names[kind].length > 0), ...names };
}

// names what a receipt lists for a question or an error.
export function listNames({ types, callables, functions, globals }: Names) {
  const names = [...types, ...callables.map(name => name + '()'), ...globals, ...functions.map(name => 'variables in ' + name)];
  return names.slice(0, 12).join(', ') + (names.length > 12 ? ' and ' + (names.length - 12) + ' more' : '');
}

// rizin reads no enum with a type of its own, but a project can hold one.
const enumType = /\b(enum\s+(\w+))\s*:\s*(\w[\w ]*?)(?=\s*\{)/g;

async function importSource(
  run: Command, project: ProjectText, { source: text, files }: { source?: string; files?: HeaderFile[] }, importHeader: (data: Uint8Array) => void,
): Promise<Pick<TypeReceipt, 'left_out'>> {
  if ((text === undefined) === (files === undefined)) throw new ToolError('invalid-argument', 'Give the declarations as source or as files.');
  const { source, places, leftOut } = joinHeaders(files ?? [{ name: '', text: text! }]);
  const enums = [...source.matchAll(enumType)];
  for (const [, , name, type] of enums) {
    const record = run('tj ' + literal(type)).trim();
    if (!record || (parseNativeJson(record) as RecordValue).kind !== 'atomic') {
      throw new Error('Rizin has no integer type named ' + type + ' for the enum ' + name + '.');
    }
  }
  try {
    importHeader(headerBytes(source.replace(enumType, '$1')));
  } catch (error) {
    const reason = String(error);
    const line = files && / on line (\d+)/.exec(reason);
    const unnamed = reason.includes('should contain at least one declarator');
    const taken = /storing the new callable type: "(.+?)"/.exec(reason);
    if (unnamed) throw new Error('Rizin needs a name for every struct or union member. Name the unnamed ones and import again.');
    if (taken) throw new Error('Rizin already has a function type named ' + taken[1] + '. Rename it or leave it out, then import again.');
    if (line) throw new Error('Rizin cannot read the declaration at ' + places[Number(line[1]) - 1] + '.');
    throw error;
  }
  if (enums.length) await project.load(editSection(project.save(), '/core/analysis/types', text =>
    enums.reduce((lines, [, , name, type]) => lines.replace(new RegExp('^enum\\.' + name + '=.*\n', 'm'), `$&enum.${name}.@type=${type}\n`), text)));
  return leftOut.length ? { left_out: leftOut } : {};
}

function checkMembers(run: Command, { types }: Definitions, names: string[]) {
  const { layoutOf } = typeReader(run);
  for (const name of names) {
    // rizin has no record of a structure without any known member.
    const member = layoutOf(name)?.members.find(({ size }) => size === null)?.name
      ?? (run('tj ' + literal(name)).trim() ? undefined : Object.keys(types.get(name)?.members ?? {})[0]);
    if (member) throw new Error('Rizin does not know the type of ' + name + '.' + member + '. Declare it in the same header.');
  }
}

export async function editTypes(
  run: Command, project: ProjectText, change: TypeEdit, importHeader: (data: Uint8Array) => void,
): Promise<TypeReceipt> {
  const before = readDefinitions(run);
  if (change.kind === 'import') {
    const leftOut = await importSource(run, project, change, importHeader);
    const after = readDefinitions(run);
    const receipt = compareDefinitions(before, after);
    checkMembers(run, after, receipt.types);
    return { ...receipt, ...leftOut };
  }
  if (change.kind !== 'rename' && change.kind !== 'remove' && change.kind !== 'replace') throw new Error('Unknown type change.');
  const argument = literal(change.name);
  const current = before.types.get(change.name);
  if (!current) throw new Error('The selected type no longer exists.');
  const next = change.kind === 'rename' ? identifier(change.next) : null;
  if (next === change.name) return compareDefinitions(before, before);
  if (next && before.types.has(next)) throw new Error('A type already uses that name.');
  const users = findUsers(before, change.name);
  if (!change.confirm && kinds.some(kind => users[kind].length)) return { changed: false, needsConfirm: true, ...users };
  if (change.kind === 'replace') {
    const backup = project.save();
    run('t- ' + argument);
    const leftOut = await importSource(run, project, change, importHeader);
    const after = readDefinitions(run);
    if (!after.types.has(change.name)) throw new Error('The text has to define ' + change.name + '. Rename the type to give it another name.');
    const receipt = compareDefinitions(before, after);
    checkMembers(run, after, [change.name, ...receipt.types]);
    // the old one can hold offsets from debug information.
    if (!receipt.changed) await project.load(backup);
    return { ...receipt, ...leftOut };
  }
  run(next ? 'tr ' + argument + ' ' + next : 't- ' + argument);
  const after = readDefinitions(run);
  const renamed = next && after.types.get(next);
  if (after.types.has(change.name) || (next && (!renamed || renamed.kind !== current.kind || renamed.size !== current.size))) {
    throw new Error('Rizin could not verify the type ' + (next ? 'rename.' : 'removal.'));
  }
  // rizin only lays out the users of a removed type when it loads the project.
  if (!next && kinds.some(kind => users[kind].length)) await project.load(project.save());
  return compareDefinitions(before, after);
}
