import { literal, stripAnsi } from './command.js';
import { blankComments, joinHeaders, type HeaderFile } from './headerText.js';
import { ToolError } from './toolError.js';
import { requireAddress, requireMapped, type Address } from './location.js';
import type { ProjectText } from './functionBlocks.js';
import { checkIdentifier } from './names.js';
import { parseNativeJson } from './nativeJson.js';
import { editSection } from './revision.js';
import { savedOffsets, savedStructs, spellings, typeReader, withoutEnd, type TypeLayout, type TypeMember, type TypeValue } from './typeLayout.js';

type Command = (command: string) => string;
type RecordValue = Record<string, unknown>;

export const headerByteLimit = 64 * 1024;
export type TypeCategory = 'type' | 'callable' | 'convention';
// confirm accepts that everything using the type changes with it.
export type TypeEdit =
  // confirm accepts that it replaces existing types.
  | { kind: 'import'; source?: string; files?: HeaderFile[]; confirm?: boolean }
  | { kind: 'rename'; name: string; next: string; confirm?: boolean }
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
  needsConfirm?: boolean;
  left_out?: string[];
  // types whose members moved from debug info offsets to usual alignment.
  realigned?: string[];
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

// rizin is silent about a missing type database, and a program can bring all its type names,
// so check the files rizin reads for this target.
export function missingDatabases(run: Command, { readdir }: { readdir(path: string): string[] }, shipped: string[] = []) {
  const [arch, bits, os] = ['analysis.arch', 'asm.bits', 'asm.os'].map(name => run('e ' + name).trim());
  const system = os.replace('darwin', 'macos');
  const wanted = [
    'types-atomic', 'types-libc', 'types-' + bits, `types-${arch}`, `types-${arch}-${bits}`, 'types-' + system, `types-${system}-${bits}`,
    `types-${arch}-${system}`, `types-${arch}-${system}-${bits}`, 'functions-libc', 'functions-' + system,
  ].filter(name => shipped.includes('types/' + name + '.sdb'));
  if (!wanted.length) return null;
  const share = run('e dir.prefix').trim() + '/share/rizin';
  const types = readdir(share).includes('types') ? readdir(share + '/types') : [];
  const missing = wanted.filter(name => !types.includes(name + '.sdb'));
  return missing.length ? `Rizin could not load its type databases (${missing.join(', ')}). The file is open, but types and prototypes of the system `
    + 'are missing and the analysis finds less. Restart RzWeb and open the file as a new project.' : null;
}

export function namedType(text: string) {
  const name = withoutEnd(text.replace(/^(?:const )?(?:(?:struct|union|enum) )?/, ''), /(?: |\*|\bconst|\[\d*\]|\(\*+\)(?=\[))+/g);
  // a parenthesis outside a template belongs to a function.
  return /^(?:void|unknown_t)?$| \(/.test(name.replace(/^([^<]*)<.*>/, '$1')) ? undefined : name;
}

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

const unnamed = /\banonymous (?:struct|union|enum) \d+\b/g;
const isUnnamed = (name: string) => /^anonymous (?:struct|union|enum) \d+$/.test(name);

const innerName = /[^\w.][\w.]+(?=[)[])/;

// debug info names the function itself, and rizin writes one returning a function pointer as
// "int (*inner)(int) (*outer)(char)".
function namePointer(declaration: string, name: string) {
  const groups: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < declaration.length; i++) {
    if (declaration[i] === '(' && !depth++) start = i;
    if (declaration[i] === ')' && !--depth) groups.push(declaration.slice(start, i + 1));
  }
  if (!groups[0]?.startsWith('(*') || groups.length % 2) return declaration;
  let before = declaration.slice(0, declaration.indexOf('('));
  const after = [';'];
  for (let i = 0; i < groups.length; i += 2) {
    const place = innerName.exec(groups[i]);
    if (!place) return before + groups[i] + groups[i + 1] + after.reverse().join('');
    before += groups[i].slice(0, place.index + 1);
    after.push(groups[i].slice(place.index + place[0].length) + groups[i + 1]);
  }
  return before + name + after.reverse().join('');
}

function nameMembers(run: Command, text: string, name: string) {
  const [, kind] = /^(struct|union) /.exec(text) ?? [];
  if (!kind || !text.includes('(*')) return text;
  const members = Object.keys(readObject(run, (kind === 'struct' ? 'tsj ' : 'tuj ') + literal(name)).members as RecordValue);
  let at = 0;
  return text.replace(/^\t.*;$/gm, line => namePointer(line, members[at++]));
}

// rizin prints enum values unsigned, the enum's type says whether they have a sign.
const hasSign = (isUnsigned: (type: string) => boolean, text: string) => {
  const [, head = ''] = /^enum ([^{\n]*) \{/.exec(text) ?? [];
  return !head.includes(' : ') || !isUnsigned(head.slice(head.indexOf(' : ') + 3));
};

function signedValue(value: unknown) {
  const signed = BigInt.asIntN(64, BigInt(value as string | number));
  return Number.isSafeInteger(Number(signed)) ? Number(signed) : String(signed);
}

// rizin writes unnamed parts as "struct anonymous struct 0". reused parts repeat and can double per level,
// so too deep or long ones keep rizin's name.
function declarationOf(
  run: Command, isUnsigned: (type: string) => boolean, command: string, name: string, depth = 0, room = { left: 1_000_000 },
): string {
  const text = nameMembers(run, stripAnsi(run(command + literal(name))), name).replace(/^typedef .*;$/m, line => line.includes('(*') ? namePointer(line, name) : line);
  const signed = !text.startsWith('enum ') || !hasSign(isUnsigned, text) ? text
    : text.replace(/ = (0x[89a-f][0-9a-f]{15})(?=,?$)/gm, (_, value) => ' = ' + BigInt.asIntN(64, BigInt(value)));
  return signed.split('\n').map(line => {
    const indent = '\n' + /^\t*/.exec(line)![0];
    return line.replace(/\b(struct|union|enum) (anonymous \1 \d+)\b(?! \{)/g, (whole, kind, part) => {
      if (depth === 32 || room.left < 0) return whole;
      const inner = declarationOf(run, isUnsigned, 'tc ', part, depth + 1, room).trim().replace(kind + ' ' + part, kind).replace(/;$/, '');
      room.left -= inner.length;
      return inner.replace(/\n/g, indent);
    });
  }).join('\n');
}

export function inspectType(run: Command, category: TypeCategory, name: string, input?: Address, project?: () => string): TypeInfo {
  if (category === 'convention') {
    if (input != null) throw new ToolError('invalid-argument', 'A calling convention has no memory layout. Leave the address out.');
    const command = 'tccj';
    // the json of one chosen convention is no valid array.
    const record = readList(run, command).find(row => row.name === name);
    if (!record) throw new ToolError('not-found', 'Unknown calling convention.');
    return { category, name, command, record };
  }
  if (category === 'callable') {
    if (input != null) throw new ToolError('invalid-argument', 'A prototype has no memory layout. Leave the address out.');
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
  // tc prints only a typedef's name, and ttc puts it behind array sizes.
  const declaration = record.kind === 'atomic' ? undefined : declarationOf(run, reader.isUnsigned, target ? 'ttc ' : 'tc ', name)
    .replace(/^typedef ([^]*?[^\]]) ?((?:\[\d+\])+) (\w+);$/m, 'typedef $1 $3$2;');
  if (record.kind === 'enum' && hasSign(reader.isUnsigned, declaration!)) {
    members!.values = Object.fromEntries(Object.entries(members!.values as RecordValue).map(([label, value]) => [label, signedValue(value)]));
  }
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
  // tp's address argument takes zero for a variable's name, a seek does not.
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
    functions: index(run('tx').split('\n').filter(Boolean).map(line => {
      const end = line.lastIndexOf(': ');
      return { name: line.slice(0, end), type: line.slice(end + 2) };
    })),
    globals: index(readList(run, 'avglj').map(({ name, type }) => ({ name, type }))),
  };
}

const eachKind = (names: (kind: typeof kinds[number]) => string[]) =>
  Object.fromEntries(kinds.map(kind => [kind, names(kind).sort()])) as Names;

function findUsers(definitions: Definitions, name: string, seen = new Set([name])): Names {
  const escaped = name.replace(/[^\w ]/g, '\\$&');
  const uses = new RegExp('(?:^|[(,] ?|\\b(?:const|struct|union|enum) )' + escaped + '(?=$|[ *[(),])', 'm');
  const users = eachKind(kind => [...definitions[kind].values()].filter(({ type, ret, members, args }) =>
    uses.test([type, ret, ...Object.values(members ?? {}), ...(args ?? []).map(arg => arg.type)].join('\n')))
    .map(row => row.name));
  // an unnamed type stands for the one around it.
  const around = users.types.filter(part => isUnnamed(part) && !seen.has(part)).map(part => findUsers(definitions, part, seen.add(part)));
  return eachKind(kind => [...new Set([users, ...around].flatMap(found => found[kind]))]
    .filter(user => kind !== 'types' || (user !== name && !isUnnamed(user))));
}

const usedParts = ({ types, callables }: Definitions) => new Set([...types.values(), ...callables.values()]
  .flatMap(({ name: _, ...row }) => JSON.stringify(row).match(unnamed) ?? []));

// unnamed numbers change with each import, so compare parts by content.
function comparer(before: Definitions, after: Definitions) {
  const known = new Map<string, string>();
  const [old, now] = [before, after].map(definitions => {
    const parts = new Map<string, string>();
    const write = (row?: Definition): string | undefined => row && JSON.stringify(row)
      // a header names a pointer's function like the member, debug info does not.
      .replace(/(\(\*[*(]{0,20})[\w.]+(?=[)[])/g, '$1')
      .replace(unnamed, part => {
        if (!parts.has(part)) {
          // a damaged one can contain itself.
          parts.set(part, '');
          const { name: _, ...rest } = definitions.types.get(part) ?? { name: part };
          const text = write(rest as Definition)!;
          // json has no line break, so no name looks like this.
          if (!known.has(text)) known.set(text, '\n' + known.size);
          parts.set(part, known.get(text)!);
        }
        return parts.get(part)!;
      });
    return write;
  });
  return (kind: typeof kinds[number], name: string) => old(before[kind].get(name)) === now(after[kind].get(name));
}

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
  const same = comparer(before, after);
  const names = eachKind(kind => [...new Set([...before[kind].keys(), ...after[kind].keys()])]
    .filter(name => !parts.has(name) && !same(kind, name)));
  return { changed: kinds.some(kind => names[kind].length > 0), ...names };
}

const shorten = (names: string[]) => names.slice(0, 12).join(', ') + (names.length > 12 ? ' and ' + (names.length - 12) + ' more' : '');

export function listNames({ types, callables, functions, globals }: Names) {
  return shorten([...types, ...callables.map(name => name + '()'), ...globals, ...functions.map(name => 'variables in ' + name)]);
}

export function listTaken({ types, callables, functions, globals }: Names) {
  const named = (kind: string, names: string[]) => names.length ? [(names.length > 1 ? kind + 's' : 'a ' + kind) + ' named ' + shorten(names)] : [];
  const users = listNames({ types: [], callables: [], functions, globals });
  return 'Rizin already has ' + [...named('type', types), ...named('function type', callables)].join(' and ') + '.' +
    (users && ' Used by ' + users + '.');
}

// rizin reads no enum with its own type, but a project can hold one.
const enumType = /\b(enum\s+(\w+))\s*:\s*(\w+(?: +\w+)*)(?=\s*\{)/g;

function unnamedBits(source: string) {
  const code = blankComments(source);
  const field = [...code.matchAll(/([;{,])\s*(?:((?:\w+\s+)*\w+)\s*)?:\s*\w+\s*(?=[;,])/g)].find(([, start, text = '']) => {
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
  const enums = [...source.matchAll(enumType)].map(([, , name, type]) => [name, spellings.get(type) ?? type] as const);
  for (const [name, type] of enums) {
    const record = run('tj ' + literal(type)).trim();
    if (!record || (parseNativeJson(record) as RecordValue).kind !== 'atomic') {
      throw new Error('Rizin has no integer type named ' + type + ' for the enum ' + name + '.');
    }
  }
  try {
    await importHeader(headerBytes(enums.reduce((text, [name, type]) =>
      text.replace(new RegExp(`\\bsizeof\\s*\\(\\s*enum\\s+${name}\\s*\\)`, 'g'), `sizeof(${type})`), source.replace(enumType, '$1'))));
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
    enums.reduce((lines, [name, type]) => lines.replace(new RegExp('^enum\\.' + name + '=.*\n', 'm'), `$&enum.${name}.@type=${type}\n`), text)));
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

function savedLayouts(run: Command, text: string, names: Iterable<string>) {
  const placed = typeReader(run, () => text), usual = typeReader(run), saved = savedStructs(text);
  return new Map([...names].flatMap(name => {
    const offsets = savedOffsets(saved, name), layout = offsets && placed.layoutOf(name);
    if (!layout) return [];
    const aligned = usual.layoutOf(name);
    const plain = JSON.stringify([layout.members, layout.size]) === JSON.stringify([aligned?.members, aligned?.size]);
    return [[name, { offsets, members: layout.members, plain }] as const];
  }));
}

// headers carry no debug offsets. members keep theirs up to the first of another size.
async function keepOffsets(run: Command, project: ProjectText, layouts: ReturnType<typeof savedLayouts>): Promise<Pick<TypeReceipt, 'realigned'>> {
  if (!layouts.size) return {};
  const before = project.save();
  let data = before;
  const layoutsNow = () => {
    const text = new TextDecoder('latin1').decode(data);
    const { layoutOf } = typeReader(run, () => text);
    return new Map([...layouts.keys()].flatMap(name => {
      const members = layoutOf(name)?.members;
      return members ? [[name, members] as const] : [];
    }));
  };
  const place = (offsets: Map<string, number | null>) => {
    data = editSection(data, '/core/analysis/types', text => text.split('\n').map(line => {
      const offset = offsets.get(line.slice(0, line.indexOf('=')));
      return offset == null ? line : line.replace(/,\d+(,\d+)$/, `,${offset}$1`);
    }).join('\n'));
  };
  const keys = (name: string, members: TypeMember[], offset: (member: TypeMember, at: number) => number | null) =>
    members.map((member, at) => [`struct.${name}.${member.name}`, offset(member, at)] as const);
  const keptOf = (name: string, members: TypeMember[]) => {
    const old = layouts.get(name)!.members;
    const other = members.findIndex(({ size, bits }, at) => size !== old[at]?.size || bits !== old[at]?.bits);
    return other < 0 ? members.length : other;
  };
  let now = layoutsNow();
  // a member's size can depend on another type's offsets.
  for (let last; last !== data;) {
    last = data;
    place(new Map([...now].flatMap(([name, members]) => {
      const kept = keptOf(name, members);
      return keys(name, members, (_, at) => at < kept ? layouts.get(name)!.offsets[at] : 0);
    })));
    if (last !== data) now = layoutsNow();
  }
  place(new Map([...now].flatMap(([name, members]) => {
    const kept = keptOf(name, members);
    return keys(name, members, ({ offset, bits }, at) => at < kept || bits !== undefined ? null : offset);
  })));
  if (data !== before) await project.load(data);
  const realigned = [...now].filter(([name, members]) => {
    const { members: old, plain } = layouts.get(name)!;
    return !plain && keptOf(name, members) < Math.min(members.length, old.length);
  }).map(([name]) => name);
  return realigned.length ? { realigned } : {};
}

// rizin refuses names it already has, so old definitions go first.
async function importOver(
  run: Command, project: ProjectText, change: TypeEdit & { kind: 'import' }, importHeader: ImportHeader, before: Definitions,
): Promise<TypeReceipt> {
  const backup = project.save();
  const old = { types: new Set<string>(), callables: new Set<string>() };
  const text = new TextDecoder('latin1').decode(backup);
  let layouts: ReturnType<typeof savedLayouts> = new Map();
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
        // part of the header may already be in.
        await project.load(backup);
        layouts = savedLayouts(run, text, [...old.types].flatMap(name => [name, ...findUsers(before, name).types]));
        for (const name of old.types) run('t- ' + literal(name));
        for (const name of old.callables) run('tf- ' + literal(name));
      }
    }
  });
  let after = readDefinitions(run);
  const same = comparer(before, after), saved = savedStructs(text);
  const placed = [...old.types].filter(name => savedOffsets(saved, name) && same('types', name));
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
  if (!asks) return { ...receipt, ...leftOut, ...receipt.changed && await keepOffsets(run, project, layouts) };
  const users = types.map(name => findUsers(before, name));
  return { changed: false, needsConfirm: true,
    ...eachKind(kind => [...new Set([{ types, callables, functions: [], globals: [] }, ...users].flatMap(found => found[kind]))]) };
}

// no c text can declare c++ members like _vptr.shape, so they import under other names.
async function importMembers(
  run: Command, project: ProjectText, change: TypeEdit & { kind: 'replace' }, importHeader: ImportHeader, members: string[],
): Promise<Pick<TypeReceipt, 'left_out'>> {
  const plain = new Map(members.filter(name => /[^\w]/.test(name)).map(name => [name, name.replace(/\W/g, '_')]));
  const source = change.source && [...plain].reduce((text, [name, next]) => text.split(name).join(next), change.source);
  const leftOut = await importSource(run, project, { ...change, source }, importHeader);
  const used = [...plain].filter(([name]) => change.source?.includes(name));
  if (used.length) await project.load(editSection(project.save(), '/core/analysis/types', text => text.split('\n').map(line => {
    const at = line.indexOf('='), key = line.slice(0, at);
    const own = ['struct.', 'union.'].map(kind => kind + change.name).find(start => key === start || key.startsWith(start + '.'));
    if (!own) return line;
    if (key === own) return key + '=' + line.slice(at + 1).split(',').map(name => used.find(([, next]) => next === name)?.[0] ?? name).join(',');
    const [name] = used.find(([, next]) => key === own + '.' + next) ?? [];
    return name ? own + '.' + name + line.slice(at) : line;
  }).join('\n')));
  return leftOut;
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
  const next = change.kind === 'rename' ? checkIdentifier(change.next) : null;
  if (next === change.name) return compareDefinitions(before, before);
  if (next && before.types.has(next)) throw new ToolError('invalid-name', 'A type already uses that name. Choose another one, or remove that type first.');
  // some c++ types cannot be declared in c, so unedited ones are not read again.
  if (change.kind === 'replace' && change.source !== undefined && run('tj ' + argument).trim()
    && change.source.trim() === inspectType(run, 'type', change.name).declaration?.trim()) return compareDefinitions(before, before);
  const users = findUsers(before, change.name);
  if (change.kind === 'replace' && isUnnamed(change.name)) {
    throw new Error('This type has no name of its own.' + (users.types.length ? ' Change it in the definition of ' + users.types.join(', ') + '.' : ''));
  }
  if (!change.confirm && kinds.some(kind => users[kind].length)) return { changed: false, needsConfirm: true, ...users };
  if (change.kind === 'replace') {
    const backup = project.save();
    const members = Object.keys(current.members ?? {});
    const layouts = savedLayouts(run, new TextDecoder('latin1').decode(backup), [change.name, ...users.types]);
    run('t- ' + argument);
    const leftOut = await importMembers(run, project, change, importHeader, members);
    const after = dropParts(run, before, readDefinitions(run));
    if (!after.types.has(change.name)) throw new Error('The text has to define ' + change.name + '. Rename the type to give it another name.');
    const receipt = compareDefinitions(before, after);
    checkMembers(run, after, [change.name, ...receipt.types]);
    const own = new Set(members.map(name => name.replace(/\W/g, '_')));
    const changed = kinds.some(kind => receipt[kind].some(name => kind !== 'callables' || before.callables.has(name) || !own.has(name)));
    // the old one can hold offsets from debug info.
    if (!changed) await project.load(backup);
    return changed ? { ...receipt, ...leftOut, ...await keepOffsets(run, project, layouts) } : { ...compareDefinitions(before, before), ...leftOut };
  }
  run(next ? 'tr ' + argument + ' ' + next : 't- ' + argument);
  const after = dropParts(run, before, readDefinitions(run));
  const renamed = next && after.types.get(next);
  if (after.types.has(change.name) || (next && (!renamed || renamed.kind !== current.kind || renamed.size !== current.size))) {
    throw new Error('Rizin could not verify the type ' + (next ? 'rename.' : 'removal.'));
  }
  // rizin lays out users of a removed type only on project load.
  if (!next && kinds.some(kind => users[kind].length)) await project.load(project.save());
  return compareDefinitions(before, after);
}
