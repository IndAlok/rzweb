import { literal, stripAnsi } from './command.js';
import { blankComments, joinHeaders, type HeaderFile } from './headerText.js';
import { ToolError } from './toolError.js';
import { requireAddress, requireMapped, type Address } from './location.js';
import type { ProjectText } from './functionBlocks.js';
import { parseNativeJson } from './nativeJson.js';
import { editSection } from './revision.js';
import { savedOffsets, spellings, typeReader, type TypeLayout, type TypeMember, type TypeValue } from './typeLayout.js';

type Command = (command: string) => string;
type RecordValue = Record<string, unknown>;

export const headerByteLimit = 64 * 1024;
export type TypeCategory = 'type' | 'callable' | 'convention';
// confirm accepts that everything using the type changes with it.
export type TypeEdit =
  // one text, or files that include each other.
  // confirm accepts that it replaces what exists already.
  | { kind: 'import'; source?: string; files?: HeaderFile[]; confirm?: boolean }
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
  // nothing was changed. the names use the type, or an import would replace them.
  needsConfirm?: boolean;
  // system headers that an import did without.
  left_out?: string[];
}

function object(value: unknown): value is RecordValue {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function readObject(run: Command, command: string, absent = 'Rizin returned no record for ' + command): RecordValue {
  const text = run(command);
  const result: unknown = text.trim() ? parseNativeJson(text) : null;
  if (!object(result)) throw new ToolError('not-found', absent);
  return result;
}

// one type and one prototype that only this set of databases defines. debug information that declares a struct
// or union without its members takes the place of the database's own, so the type is an enum that few programs know.
const databaseNames: Record<string, [type: string, callable: string]> = {
  libc: ['sock_domain', 'strtod'],
  linux: ['access_perm', '__cxa_throw'],
  macos: ['__idtype', '__assert_rtn'],
  windows: ['__DPI_HOSTING_BEHAVIOR', 'CreateThread'],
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

// a type for a variable or an argument.
export function typeArgument(value: string) {
  const type = value.trim();
  if (type.length > 128 || !/^[a-zA-Z_]\w*(?:[ \t]+\w+|[ \t]*\*)*$/.test(type.replace(/(?:[ \t]*\[[1-9]\d{0,6}\])+$/, ''))) {
    throw new ToolError('invalid-argument', 'Enter a named C type, optionally with qualifiers, pointer levels or array sizes, such as char [16].');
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

// what rizin calls a struct, union or enum without a name.
const unnamed = /\banonymous (?:struct|union|enum) \d+\b/g;
const isUnnamed = (name: string) => /^anonymous (?:struct|union|enum) \d+$/.test(name);

// a type in c that can be imported again. rizin writes the unnamed parts as "struct anonymous struct 0" and -2 as 0xfffffffffffffffe.
function declarationOf(run: Command, isUnsigned: (type: string) => boolean, command: string, name: string): string {
  const text = stripAnsi(run(command + literal(name)));
  const [, base] = /^enum [^{\n]*? : ([^{\n]+) \{/.exec(text) ?? [];
  const signed = !text.startsWith('enum ') || (base && isUnsigned(base)) ? text
    : text.replace(/ = (0x[89a-f][0-9a-f]{15})(?=,?$)/gm, (_, value) => ' = ' + BigInt.asIntN(64, BigInt(value)));
  return signed.replace(/\b(struct|union|enum) (anonymous \1 \d+)\b(?! \{)/g, (_, kind, part, at) =>
    declarationOf(run, isUnsigned, 'tc ', part).trim().replace(kind + ' ' + part, kind).replace(/;$/, '')
      .replace(/\n/g, '\n' + /^\t*/.exec(signed.slice(signed.lastIndexOf('\n', at) + 1))![0]));
}

export function inspectType(run: Command, category: TypeCategory, name: string, input?: Address, project?: () => string): TypeInfo {
  if (category === 'convention') {
    if (input != null) throw new ToolError('invalid-argument', 'A calling convention has no memory layout.');
    const command = 'tccj';
    // the json of one chosen convention is no valid array.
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
  const declaration = record.kind === 'atomic' ? undefined : declarationOf(run, reader.isUnsigned, target ? 'ttc ' : 'tc ', name)
    .replace(/^typedef ([^]*?) ?((?:\[\d+\])+) (\w+);$/m, 'typedef $1 $3$2;');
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
  const overlay = stripAnsi(run('tp ' + argument + ' @ ' + address));
  if (!overlay.trim()) throw new Error('Rizin returned no formatted data for this type.');
  return { ...type, address, overlay };
}

function headerBytes(source: string) {
  const code = blankComments(source);
  if (!code.trim()) throw new Error('Enter at least one C declaration.');
  if (source.includes('\0')) throw new Error('The declarations contain NUL characters. Save them as UTF-8 text and load them again.');
  const encoder = new TextEncoder();
  const bytes = encoder.encode(source);
  if (bytes.length > headerByteLimit) throw new Error('The C header exceeds 64 KiB.');
  if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== source)
    throw new Error('The C header must contain valid Unicode.');
  return encoder.encode(code.replace(/\b(?:unsigned|signed|short|long|int|char|double)\b(?:\s+(?:unsigned|signed|short|long|int|char|double)\b)*/g, words => {
    const name = spellings.get(words.split(/\s+/).join(' '));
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

function findUsers(definitions: Definitions, name: string): Names {
  const escaped = name.replace(/[^\w ]/g, '\\$&');
  const uses = new RegExp('(?:^|[(,] ?|\\b(?:const|struct|union|enum) )' + escaped + '(?=$|[ *[(),])', 'm');
  const users = eachKind(kind => [...definitions[kind].values()].filter(({ type, ret, members, args }) =>
    uses.test([type, ret, ...Object.values(members ?? {}), ...(args ?? []).map(arg => arg.type)].join('\n')))
    .map(row => row.name));
  // an unnamed type stands for the one around it.
  const around = users.types.filter(isUnnamed).map(part => findUsers(definitions, part));
  return eachKind(kind => [...new Set([users, ...around].flatMap(found => found[kind]))]
    .filter(user => kind !== 'types' || (user !== name && !isUnnamed(user))));
}

// the unnamed types that others are made of.
const usedParts = ({ types, callables }: Definitions) => new Set([...types.values(), ...callables.values()]
  .flatMap(({ name: _, ...row }) => JSON.stringify(row).match(unnamed) ?? []));

// a definition with its unnamed parts, whose numbers change with each import.
const written = (definitions: Definitions, row?: Definition): string | undefined => row && JSON.stringify(row)
  .replace(unnamed, part => {
    const { name: _, ...rest } = definitions.types.get(part) ?? { name: part };
    return written(definitions, rest as Definition)!;
  });

// a changed type leaves its old unnamed parts behind.
function dropParts(run: Command, before: Definitions, after: Definitions) {
  const known = usedParts(before);
  for (;;) {
    const used = usedParts(after);
    const left = [...after.types.keys()].filter(name => isUnnamed(name) && !used.has(name) && (known.has(name) || !before.types.has(name)));
    if (!left.length) return after;
    for (const name of left) {
      run('t- ' + literal(name));
      after.types.delete(name);
    }
  }
}

function compareDefinitions(before: Definitions, after: Definitions): TypeReceipt {
  const parts = new Set([...usedParts(before), ...usedParts(after)]);
  const names = eachKind(kind => [...new Set([...before[kind].keys(), ...after[kind].keys()])]
    .filter(name => !parts.has(name) && written(before, before[kind].get(name)) !== written(after, after[kind].get(name))));
  return { changed: kinds.some(kind => names[kind].length > 0), ...names };
}

const shorten = (names: string[]) => names.slice(0, 12).join(', ') + (names.length > 12 ? ' and ' + (names.length - 12) + ' more' : '');

// names what a receipt lists for a question or an error.
export function listNames({ types, callables, functions, globals }: Names) {
  return shorten([...types, ...callables.map(name => name + '()'), ...globals, ...functions.map(name => 'variables in ' + name)]);
}

// says what an import would replace.
export function listTaken({ types, callables, functions, globals }: Names) {
  const named = (kind: string, names: string[]) => names.length ? [(names.length > 1 ? kind + 's' : 'a ' + kind) + ' named ' + shorten(names)] : [];
  const users = listNames({ types: [], callables: [], functions, globals });
  return 'Rizin already has ' + [...named('type', types), ...named('function type', callables)].join(' and ') + '.' +
    (users && ' Used by ' + users + '.');
}

// rizin reads no enum with a type of its own, but a project can hold one.
const enumType = /\b(enum\s+(\w+))\s*:\s*(\w[\w ]*?)(?=\s*\{)/g;

// the line of the first bit field without a name.
function unnamedBits(source: string) {
  const code = blankComments(source);
  const field = [...code.matchAll(/([;{,])\s*((?:\w+\s+)*\w+)?\s*:\s*\w+\s*(?=[;,])/g)].find(([, start, text = '']) => {
    const words = text.split(/\s+/).filter(word => !/^(?:const|volatile|enum|)$/.test(word));
    return start === ',' ? !words.length : words.length < 2 || words.every(word => /^(?:unsigned|signed|short|long|int|char)$/.test(word));
  });
  return field && code.slice(0, field.index + field[0].indexOf(':')).split('\n').length;
}

type ImportHeader = (data: Uint8Array) => void | Promise<void>;

async function importSource(
  run: Command, project: ProjectText, { source: text, files }: { source?: string; files?: HeaderFile[] }, importHeader: ImportHeader,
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
    await importHeader(headerBytes(source.replace(enumType, '$1')));
  } catch (error) {
    const reason = String(error);
    const line = files && / on line (\d+)/.exec(reason);
    const bits = unnamedBits(source);
    const nameless = reason.includes('should contain at least one declarator');
    if (nameless) throw new Error('Rizin needs a name for every struct or union member. Name the unnamed ones and import again.');
    if (bits) throw new Error('Rizin needs a name for every bit field. Name the one at ' + (files ? places[bits - 1] : 'line ' + bits) + ' and import again.');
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

// rizin refuses a header with a name it has already, so the old definitions go first.
async function importOver(
  run: Command, project: ProjectText, change: TypeEdit & { kind: 'import' }, importHeader: ImportHeader, before: Definitions,
): Promise<TypeReceipt> {
  const backup = project.save();
  const old = { types: new Set<string>(), callables: new Set<string>() };
  const leftOut = await importSource(run, project, change, async data => {
    for (;;) {
      try {
        return await importHeader(data);
      } catch (error) {
        const names = [...String(error).matchAll(/(?:type|Typedef) "([^"]+)" already exists|storing the new callable type: "([^"]+)"/g)];
        const types = names.flatMap(([, name]) => before.types.has(name) && !old.types.has(name) ? name : []);
        const callables = names.flatMap(([, , name]) => before.callables.has(name) && !old.callables.has(name) ? name : []);
        if (!types.length && !callables.length) throw error;
        types.forEach(name => old.types.add(name));
        callables.forEach(name => old.callables.add(name));
        // a part of the header can be in already.
        await project.load(backup);
        for (const name of old.types) run('t- ' + literal(name));
        for (const name of old.callables) run('tf- ' + literal(name));
      }
    }
  });
  let after = readDefinitions(run);
  // a header has no offsets from debug information.
  const text = new TextDecoder('latin1').decode(backup);
  const placed = [...old.types].filter(name => savedOffsets(text, name) && written(before, before.types.get(name)) === written(after, after.types.get(name)));
  if (placed.length) {
    const lines = (name: string) => new RegExp('^struct\\.' + name + '[.=].*\n', 'gm');
    await project.load(editSection(project.save(), '/core/analysis/types', now => placed.reduce((all, name) =>
      all.replace(lines(name), '') + (text.match(lines(name)) ?? []).join(''), now)));
    after = readDefinitions(run);
  }
  after = dropParts(run, before, after);
  const receipt = compareDefinitions(before, after);
  checkMembers(run, after, receipt.types);
  const types = receipt.types.filter(name => old.types.has(name)), callables = receipt.callables.filter(name => old.callables.has(name));
  const asks = !change.confirm && types.length + callables.length > 0;
  if (asks || !receipt.changed) await project.load(backup);
  if (!asks) return { ...receipt, ...leftOut };
  const users = types.map(name => findUsers(before, name));
  return { changed: false, needsConfirm: true,
    ...eachKind(kind => [...new Set([{ types, callables, functions: [], globals: [] }, ...users].flatMap(found => found[kind]))]) };
}

export async function editTypes(
  run: Command, project: ProjectText, change: TypeEdit, importHeader: (data: Uint8Array) => void,
): Promise<TypeReceipt> {
  const before = readDefinitions(run);
  if (change.kind === 'import') return importOver(run, project, change, importHeader, before);
  if (change.kind !== 'rename' && change.kind !== 'remove' && change.kind !== 'replace') throw new Error('Unknown type change.');
  const argument = literal(change.name);
  const current = before.types.get(change.name);
  if (!current) throw new Error('The selected type no longer exists.');
  const next = change.kind === 'rename' ? identifier(change.next) : null;
  if (next === change.name) return compareDefinitions(before, before);
  if (next && before.types.has(next)) throw new Error('A type already uses that name.');
  const users = findUsers(before, change.name);
  if (change.kind === 'replace' && isUnnamed(change.name)) {
    throw new Error('This type has no name of its own.' + (users.types.length ? ' Change it in the definition of ' + users.types.join(', ') + '.' : ''));
  }
  if (!change.confirm && kinds.some(kind => users[kind].length)) return { changed: false, needsConfirm: true, ...users };
  if (change.kind === 'replace') {
    const backup = project.save();
    run('t- ' + argument);
    const leftOut = await importSource(run, project, change, importHeader);
    const after = dropParts(run, before, readDefinitions(run));
    if (!after.types.has(change.name)) throw new Error('The text has to define ' + change.name + '. Rename the type to give it another name.');
    const receipt = compareDefinitions(before, after);
    checkMembers(run, after, [change.name, ...receipt.types]);
    // the old one can hold offsets from debug information.
    if (!receipt.changed) await project.load(backup);
    return { ...receipt, ...leftOut };
  }
  run(next ? 'tr ' + argument + ' ' + next : 't- ' + argument);
  const after = dropParts(run, before, readDefinitions(run));
  const renamed = next && after.types.get(next);
  if (after.types.has(change.name) || (next && (!renamed || renamed.kind !== current.kind || renamed.size !== current.size))) {
    throw new Error('Rizin could not verify the type ' + (next ? 'rename.' : 'removal.'));
  }
  // rizin only lays out the users of a removed type when it loads the project.
  if (!next && kinds.some(kind => users[kind].length)) await project.load(project.save());
  return compareDefinitions(before, after);
}
