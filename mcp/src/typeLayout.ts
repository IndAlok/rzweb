// where a compiler puts the members of a record. rizin's reports leave out padding, and never show the
// offsets it read from debug information.
import { literal, stripAnsi } from './command.js';
import { address64 } from './location.js';
import { parseNativeJson } from './nativeJson.js';

type Command = (command: string) => string;

export interface TypeMember {
  name: string;
  type: string;
  // null after a member of unknown size.
  offset: number | null;
  size: number | null;
  // where a bit field starts within the byte at its offset, and its width.
  bit?: number;
  bits?: number;
}

export interface TypeLayout {
  size: number | null;
  align: number;
  offsets: 'debug information' | 'alignment';
  members: TypeMember[];
}

export interface TypeValue extends TypeMember {
  value: string;
}

type Shape = { size: number | null; align: number } & (
  | { kind: 'signed' | 'unsigned' | 'float' | 'char' | 'bool' | 'pointer' | 'bytes' }
  | { kind: 'enum'; names: Map<string, string> }
  | { kind: 'array'; item: Shape; count: number }
  | { kind: 'record'; offsets: TypeLayout['offsets']; members: { name: string; type: string; shape: Shape; at: number | null; bits?: number }[] }
);
type RecordShape = Extract<Shape, { kind: 'record' }>;

// rizin knows these only by one of their names.
export const spellings: ReadonlyMap<string, string> = new Map(Object.entries({
  unsigned: 'unsigned int', signed: 'int', 'signed int': 'int', 'int signed': 'int', 'int unsigned': 'unsigned int',
  'char unsigned': 'unsigned char', 'char signed': 'signed char',
}));

const maxValues = 1024;
// a listing page reads this many bytes at most.
const maxBytes = 65536;
const up = (value: number, step: number) => Math.ceil(value / step) * step;

function platform(run: Command) {
  let info: { bintype?: string; bits?: number } | undefined;
  try {
    info = parseNativeJson(run('iIj')) as { bintype?: string; bits?: number };
  } catch {
    // a raw file has no header.
  }
  const [arch, width, big] = run('e asm.arch;e asm.bits;e cfg.bigendian').split('\n').map(line => line.trim());
  // thumb code sets 16 on a 32-bit machine.
  const bits = Math.max(info?.bits || Number(width), arch === 'arm' ? 32 : 0);
  const pe = /^pe/.test(info?.bintype ?? '');
  const small: Record<string, number> = { avr: 1, '8051': 1, '6502': 1, z80: 1, gb: 1, pic: 1, cris: 1, m68k: 2, msp430: 2, h8300: 2, sh: 4, arc: 4, tricore: 4 };
  const limit = small[arch] ?? (arch !== 'x86' ? 8 : bits === 16 ? 2 : bits === 32 && !pe ? 4 : 8);
  // rizin knows long double as 8 bytes everywhere.
  const extended = pe || (arch === 'arm' && info?.bintype === 'mach0') ? 8 : bits === 64 ? 16 : arch === 'x86' && bits === 32 ? 12 : 8;
  return { pe, limit, extended, pointer: bits <= 16 ? 2 : bits / 8, bigEndian: big === 'true' };
}

// the offsets in a saved project, in the order of the members. they are all zero for a type from a header.
export function savedOffsets(project: string, name: string) {
  const text = '\n' + project;
  const key = '\nstruct.' + name;
  const list = text.indexOf(key + '=');
  if (list < 0) return undefined;
  const names = text.slice(list + key.length + 1, text.indexOf('\n', list + 1)).split(',');
  const offsets = names.map(member => {
    // older engines replace odd characters in the key.
    const start = Math.max(...[member, member.replace(/[^\w:]/g, '_')].map(part => text.indexOf(`${key}.${part}=`)));
    return start < 0 ? 0 : Number(/,(\d+),\d+$/.exec(text.slice(start + 1, text.indexOf('\n', start + 1)))?.[1] ?? 0);
  });
  return offsets.some(offset => offset > 0) ? offsets : undefined;
}

export function typeReader(run: Command, project?: () => string) {
  const { pe, limit, extended, pointer, bigEndian } = platform(run);
  const records = new Map<string, Shape>();
  const unknown: Shape = { kind: 'bytes', size: null, align: 1 };
  let saved: string | undefined;

  function scalar(name: string, listed: number): Shape {
    const words = name.split(/\s+/);
    const long = words.filter(word => word === 'long').length;
    const float = words.includes('double') || words.includes('float') || /^F/i.test(run('tk ' + literal(name)));
    // rizin has one size for these on all systems.
    const size = long && words.includes('double') ? extended
      : long === 1 && !float ? (pe ? 4 : Math.max(pointer, 4))
        : pe && name === 'wchar_t' ? 2
          : pointer === 2 && /^(?:unsigned )?int$/.test(name) ? 2
            : /^(?:pid|uid|gid|id)_t$/.test(name) ? Math.min(listed, 4) : listed;
    const kind = float ? (size > 8 ? 'bytes' : 'float') : /^_?bool$/i.test(name) ? 'bool' : name === 'char' ? 'char'
      : words.includes('unsigned') || /^(?:u|size_t$|char\d)/.test(name) ? 'unsigned' : 'signed';
    return { kind, size, align: Math.min(size, size > 8 && limit === 8 ? 16 : limit) };
  }

  function named(spelling: string, depth: number): Shape {
    const name = spellings.get(spelling) ?? spelling;
    const known = records.get(name);
    if (known) return known;
    const text = depth > 32 ? '' : run('tj ' + literal(name));
    if (!text.trim()) return unknown;
    const { kind, size } = parseNativeJson(text) as { kind: string; size: number };
    let shape: Shape = unknown;
    // rizin puts this in place of a removed type.
    if (name === 'unknown_t') shape = { kind: 'bytes', size: size / 8, align: 1 };
    else if (kind === 'atomic' && size > 0) shape = scalar(name, size / 8);
    else if (kind === 'typedef') {
      const { type } = parseNativeJson(run('ttj ' + literal(name))) as { type: string };
      // rizin has one wchar_t for all systems.
      shape = pe && name === 'wchar_t' ? scalar(name, 2) : shapeOf(type, depth + 1);
    } else if (kind === 'enum') {
      const { values } = parseNativeJson(run('tej ' + literal(name))) as { values: Record<string, string | number> };
      // rizin lists -2 as 0xfffffffffffffffe.
      shape = { kind: 'enum', size: size / 8, align: Math.min(size / 8, limit), names: new Map(Object.entries(values).map(([label, value]) => [String(BigInt.asIntN(64, BigInt(value))), label])) };
    } else if (kind === 'struct' || kind === 'union') shape = record(name, kind === 'union', depth + 1);
    records.set(name, shape);
    return shape;
  }

  function shapeOf(type: string, depth = 0): Shape {
    const code = type.replace(/\b(?:const|volatile|restrict|_Atomic)\b/g, ' ').replace(/\s+/g, ' ').trim();
    const address: Shape = { kind: 'pointer', size: pointer, align: Math.min(pointer, limit) };
    const call = code.indexOf('(*');
    // the part before the arguments of a function pointer may hold an array.
    const end = call < 0 ? code.length : code.indexOf(')', call);
    const sizes = [...code.slice(Math.max(call, 0), end).matchAll(/\[(\d*)\]/g)].map(([, count]) => Number(count));
    const base = code.replace(/(?:\s*\[\d*\])+$/, '');
    const item = call >= 0 || base.endsWith('*') ? address : named(base.replace(/^(?:struct|union|enum) /, ''), depth);
    return sizes.reduceRight<Shape>((shape, count) => ({
      kind: 'array', item: shape, count, align: shape.align, size: shape.size === null ? null : shape.size * count,
    }), item);
  }

  function record(name: string, union: boolean, depth = 0): RecordShape {
    const report = stripAnsi(run((union ? 'tul ' : 'tsl ') + literal(name)));
    const widths = new Map([...stripAnsi(run('tc ' + literal(name))).matchAll(/^\t.*?(\S+) : (\d+);$/gm)].map(([, member, bits]) => [member, Number(bits)]));
    const real = union || !project ? undefined : savedOffsets(saved ??= project(), name);
    const shape: RecordShape = { kind: 'record', offsets: real ? 'debug information' : 'alignment', size: null, align: 1, members: [] };
    let at: number | null = 0;
    let end: number | null = 0;
    let packed = false;
    // microsoft gives each bit field unit its whole size, and starts a new one for a type of another size.
    let unit = { bits: 0, end: 0 };
    for (const [, member, type, listed] of report.matchAll(/^\t(.*?): (.*) \(size = (\d+)(?:, offset = \d+)?\)$/gm)) {
      // a type that was never declared has no size, one that was removed keeps 8 bytes.
      const item = listed === '0' && type.includes('unknown_t') ? unknown : shapeOf(type, depth);
      const bits = widths.get(member);
      const whole = item.size === null ? null : item.size * 8;
      const known = real?.[shape.members.length];
      if (union) at = 0;
      else if (at !== null && whole !== null && pe) {
        if (unit.bits && (bits === undefined || unit.bits !== whole || at + bits > unit.end)) [at, unit] = [unit.end, { bits: 0, end: 0 }];
        if (!unit.bits) at = up(at, item.align * 8);
        if (!unit.bits && bits !== undefined) unit = { bits: whole, end: at + whole };
      } else if (at !== null && (bits === undefined || (whole && at % (item.align * 8) + bits > whole))) {
        at = up(at, item.align * 8);
      }
      // a bit field has only the offset of its unit, or none.
      if (known && (at === null || bits === undefined || at < known * 8 || at >= known * 8 + (whole ?? 0))) at = known * 8;
      shape.members.push({ name: member, type, shape: item, at, ...(bits !== undefined && { bits }) });
      // a member between two steps means that the type is packed.
      if (known !== undefined && bits === undefined && known % item.align) packed = true;
      shape.align = packed ? 1 : Math.max(shape.align, item.align);
      at = at === null || whole === null ? null : at + (bits ?? whole);
      end = end === null || at === null ? null : Math.max(end, at, unit.end);
    }
    shape.size = end === null ? null : up(Math.ceil(end / 8), shape.align);
    return shape;
  }

  const describe = ({ name, type, shape, at, bits }: RecordShape['members'][number], start = 0): TypeMember => ({
    name, type, offset: at === null ? null : start + Math.floor(at / 8), size: shape.size,
    ...(bits !== undefined && at !== null && { bit: at % 8, bits }),
  });

  function layoutOf(name: string): TypeLayout | undefined {
    const shape = named(name, 0);
    return shape.kind !== 'record' ? undefined
      : { size: shape.size, align: shape.align, offsets: shape.offsets, members: shape.members.map(member => describe(member)) };
  }

  // the bits of a number, first bit first in the order of the machine.
  function number(data: Uint8Array, at: number, bits: number) {
    const part = data.subarray(Math.floor(at / 8), Math.ceil((at + bits) / 8));
    const bytes = bigEndian ? [...part] : [...part].reverse();
    const all = bytes.reduce((value, byte) => value << 8n | BigInt(byte), 0n);
    const skip = bigEndian ? part.length * 8 - at % 8 - bits : at % 8;
    return all >> BigInt(skip) & (1n << BigInt(bits)) - 1n;
  }

  function show(shape: Shape, data: Uint8Array, at: number, width?: number): string {
    const size = shape.size ?? 0;
    const bits = width ?? size * 8;
    if (shape.kind === 'array') {
      const part = data.subarray(at / 8, at / 8 + size);
      if (shape.item.kind === 'char') return JSON.stringify(new TextDecoder().decode(part.subarray(0, (part.indexOf(0) + size + 1) % (size + 1))));
      const shown = Array.from({ length: Math.min(shape.count, 64) }, (_, i) => show(shape.item, data, at + i * (shape.item.size ?? 0) * 8));
      return '[' + shown.join(', ') + (shape.count > 64 ? ', …' : '') + ']';
    }
    if (shape.kind === 'bytes' || shape.kind === 'record') {
      return Array.from(data.subarray(at / 8, at / 8 + size), byte => byte.toString(16).padStart(2, '0')).join('');
    }
    const value = number(data, at, bits);
    const signed = BigInt.asIntN(bits, value);
    switch (shape.kind) {
      case 'pointer': return '0x' + value.toString(16);
      case 'bool': return value ? 'true' : 'false';
      case 'unsigned': return String(value);
      case 'enum': return shape.names.get(String(signed)) ?? shape.names.get(String(value)) ?? String(signed);
      case 'char': return width === undefined && value >= 32n && value < 127n ? JSON.stringify(String.fromCharCode(Number(value))) : String(signed);
      case 'float': {
        const view = new DataView(new ArrayBuffer(8));
        if (size === 4) view.setUint32(0, Number(value)); else view.setBigUint64(0, value);
        return String(size === 4 ? view.getFloat32(0) : view.getFloat64(0));
      }
      default: return String(signed);
    }
  }

  // every number, text and pointer inside a record, as far as the data goes.
  function valuesIn(whole: Shape, data: Uint8Array) {
    const found: TypeValue[] = [];
    const visit = (shape: RecordShape, start: number, prefix: string) => {
      for (const member of shape.members) {
        if (found.length >= maxValues || member.at === null || member.shape.size === null) return;
        const { shape: inner, at } = member;
        const row = describe({ ...member, name: prefix + member.name }, start);
        if (inner.kind === 'record') visit(inner, row.offset!, row.name + '.');
        else if (inner.kind === 'array' && inner.item.kind === 'record') visitAll(inner.item, inner.count, row.offset!, row.name);
        else if (start * 8 + at + (member.bits ?? inner.size! * 8) <= data.length * 8) found.push({ ...row, value: show(inner, data, start * 8 + at, member.bits) });
      }
    };
    const visitAll = (item: RecordShape, count: number, start: number, name: string) => {
      for (let i = 0; i < count && found.length < maxValues && start < data.length; i++, start += item.size!) visit(item, start, name + '[' + i + '].');
    };
    if (whole.kind === 'record') visit(whole, 0, '');
    else if (whole.kind === 'array' && whole.item.kind === 'record') visitAll(whole.item, whole.count, 0, '');
    return found;
  }

  return {
    layoutOf, sizeOf: (type: string) => shapeOf(type).size, isUnsigned: (type: string) => shapeOf(type).kind === 'unsigned',
    values: (name: string, data: Uint8Array) => valuesIn(named(name, 0), data),
    // a variable with its members, or with its only value.
    variable(type: string, data: Uint8Array) {
      const shape = shapeOf(type);
      const record = (shape.kind === 'array' ? shape.item : shape).kind === 'record';
      const whole = { name: type, offset: 0, size: shape.size, type };
      return { record, values: record || shape.size! > data.length ? valuesIn(shape, data) : [{ ...whole, value: show(shape, data, 0) } as TypeValue] };
    },
  };
}

export interface Variable {
  name: string;
  type: string;
  size: number;
  addr: string;
}

// the lines of variables in a listing. rizin's text leaves out padding and mixes up arrays of structs, so it stays
// only when it has every member at its place.
export function variableLines(run: Command, project?: () => string) {
  const usual = typeReader(run);
  let saved: typeof usual | undefined;
  return function lineOf({ name, type, size, addr }: Variable, printed: string) {
    const symbols = (parseNativeJson(run('fl.j @ ' + addr)) as { name: string; size: number }[]).flatMap(flag => flag.name === name ? [] : flag.size);
    // only a type from debug information can have other offsets, and saving the project takes a while.
    const settled = !project || symbols.includes(usual.sizeOf(type) ?? 0) || !run('ixfj').startsWith('[');
    const reader = settled ? usual : saved ??= typeReader(run, project);
    const real = reader.sizeOf(type);
    if (!real) return { size, text: printed };
    const place = (offset: number) => '0x' + (BigInt(addr) + BigInt(offset)).toString(16).padStart(8, '0');
    const bytes = run('p8 ' + Math.min(real, maxBytes) + ' @ ' + addr).match(/[0-9a-f]{2}/g) ?? [];
    const { record, values } = reader.variable(type, Uint8Array.from(bytes, byte => parseInt(byte, 16)));
    const wanted = values.map(member => place(member.offset!) + ' ' + member.name.split('.').pop());
    const shown = [...printed.matchAll(/^ *(0x[0-9a-f]+) : +(\S+) = (?!(?:struct|union)<)/gm)].map(([, at, member]) => at + ' ' + member);
    if (record ? wanted.join() === shown.join() : real === size) return { size: real, text: printed };
    const lines = values.map(member => place(member.offset!) + ' : ' + member.name + ' = ' + member.value + (member.bits ? ' (' + member.bits + '-bit)' : ''));
    return { size: real, text: ['(' + type + ' ' + name + ')', ...lines, ...(real > maxBytes ? ['…'] : [])].join('\n') };
  };
}

// the kept type over an address. rizin shows it instead of a mark that starts in it.
export function typeOver(run: Command, at: string) {
  const rows = (parseNativeJson(run('avglj')) as Variable[]).filter(({ addr }) => BigInt(addr) <= BigInt(at));
  if (!rows.length) return null;
  // the list is in the order of the addresses.
  const { name, type, addr } = rows[rows.length - 1];
  const size = typeReader(run).sizeOf(type) ?? 1;
  return BigInt(addr) + BigInt(size) > BigInt(at) ? { name, type, address: address64(addr)! } : null;
}
