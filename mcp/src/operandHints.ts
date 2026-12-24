import type { ProjectText } from './functionBlocks.js';
import { literal } from './command.js';
import { address64 } from './location.js';
import { mappedInstructions, readableMapping } from './mappedPage.js';
import { parseNativeJson } from './nativeJson.js';
import { editSection } from './revision.js';
import { typeReader } from './typeLayout.js';

type Run = (command: string) => string;
export type Hint = Record<string, unknown>;

// the argument of ahi and the number that rizin stores for it.
const bases = {
  binary: ['b', 2], octal: ['o', 8], decimal: ['10', 10], unsigned: ['10u', 11], hexadecimal: ['h', 16],
  text: ['s', 1], port: ['p', 3], 'ip-address': ['i', 32], syscall: ['S', 80],
} as const;
export type NumberBase = keyof typeof bases;
export const numberBases = Object.keys(bases) as [NumberBase, ...NumberBase[]];

export type OperandEdit = (
  | { kind: 'number-base'; base: NumberBase | null }
  | { kind: 'enum'; name: string | null }
  // a member such as point.y, or a structure for whatever lies at the offset.
  | { kind: 'member'; name: string | null }
  // its place among the numbers that the instruction shows, from 0.
) & { number?: number };

const kinds = {
  'number-base': { field: 'immbase', clear: 'ahi-' }, enum: { field: 'enum', clear: 'ahie-' }, member: { field: 'offset', clear: 'aht-' },
} as const;

const words: Record<string, (value: unknown) => string> = {
  size: value => 'instruction size ' + value,
  bits: value => value ? value + '-bit code from here' : 'usual bits from here',
  arch: value => value ? value + ' code from here' : 'usual architecture from here',
  fail: value => 'continues at ' + address64(value),
  ptr: value => 'points to ' + address64(value),
  immbase: value => 'number as ' + (numberBases.find(name => bases[name][1] === value)?.replace('-', ' ') ?? 'base ' + value),
  enum: value => 'number as enum ' + value,
  offset: value => 'offset as ' + value,
};

// what a hint does. rizin keeps one that was cleared, without any value.
export function hintParts({ addr: _addr, nword: _nword, type, jump, ...rest }: Hint) {
  const target = address64(jump);
  const branch = target ? ({ jmp: 'jumps to ', call: 'calls ' }[String(type)] ?? 'target ') + target : type ? 'type ' + type : '';
  return [...(branch ? [branch] : []), ...Object.entries(rest).map(([key, value]) => words[key]?.(value) ?? key + ' ' + value)];
}

export const sentence = (parts: string[]) => parts.join(', ').replace(/^./, first => first.toUpperCase());

export const operandText = (hint?: Hint | null) => Object.values(kinds)
  .flatMap(({ field }) => hint?.[field] === undefined ? [] : words[field](hint[field])).join(', ');

// what the listing has there. records go on in more lines.
export function shownInstruction(run: Run, at: string) {
  const range = readableMapping(at, run);
  const [row] = range ? mappedInstructions(range, 1, run).instructions : [];
  return String(row?.disasm ?? row?.opcode ?? '').split('\n')[0];
}

// counted as rizin does. numbers that end a name or follow a factor are left out.
const numbersOf = (text: string) => [...text.matchAll(/(^|[^\w.*])(0x[0-9a-f]+|\d+)/gi)]
  .map(([, before, digits]) => before === '-' ? { digits: '-' + digits, value: -Number(digits) } : { digits, value: Number(digits) });

// rizin compares with offsets that have no padding, so the layout decides what lies there.
function memberAt(run: Run, project: ProjectText, path: string, at: number) {
  const [structure, ...rest] = path.split('.');
  const reader = typeReader(run, () => new TextDecoder().decode(project.save()));
  const size = reader.layoutOf(structure)?.size;
  if (size == null) throw new Error('Rizin has no layout for a structure named ' + structure + '.');
  const members = reader.values(structure, new Uint8Array(size));
  const found = members.find(({ offset, size }) => at >= offset! && at < offset! + size!);
  const index = found && (at - found.offset!) / found.size! * Number(/\[(\d+)\]$/.exec(found.type)?.[1] ?? 1);
  const exact = found && Number.isInteger(index) ? structure + '.' + found.name + (index ? `[${index}]` : '') : null;
  const member = rest.join('.');
  if (!member || exact === path) return exact;
  const first = members.find(({ name }) => name === member || name.startsWith(member + '.') || name.startsWith(member + '['));
  return first?.offset === at ? path : null;
}

// rizin shows only one of these hints for an instruction, so a new one replaces the others.
export async function editOperand(run: Run, project: ProjectText, at: string, edit: OperandEdit, hintAt: () => Hint | null) {
  const { field, clear } = kinds[edit.kind];
  const before = hintAt();
  const value = (edit.kind === 'number-base' ? edit.base : edit.name?.trim()) || null;
  const suffix = ' @ ' + at;
  if (!value) {
    if (before?.[field] === undefined) return false;
    run(clear + suffix);
    if (hintAt()?.[field] !== undefined) throw new Error('Rizin did not remove the hint.');
    return true;
  }
  if (edit.kind === 'number-base' && !numberBases.includes(edit.base!)) throw new Error('Unknown number base.');
  if (edit.kind === 'enum' && !(parseNativeJson(run('tej')) as { name: string }[]).some(({ name }) => name === value)) {
    throw new Error('Rizin has no enum named ' + value + '.');
  }
  run(Object.values(kinds).map(({ clear }) => clear + suffix).join(';'));
  const plain = shownInstruction(run, at);
  const numbers = numbersOf(plain);
  const number = edit.number ?? 0;
  if (!numbers[number]) {
    throw new Error(numbers.length ? 'This instruction shows only ' + numbers.map(({ digits }) => digits).join(' and ') + '.'
      : 'This instruction shows no number.');
  }
  const { digits, value: shown } = numbers[number];
  let stored: string | number = value;
  if (edit.kind === 'number-base') {
    const [argument, code] = bases[edit.base!];
    run('ahi ' + argument + ' ' + number + suffix);
    stored = code;
  } else if (edit.kind === 'enum') {
    run('ahie ' + literal(value) + ' ' + number + suffix);
  } else {
    const member = memberAt(run, project, value, shown);
    if (!member) throw new Error(value + ' does not fit the offset ' + digits + '.');
    // aht cannot choose the number, but it keeps the last choice.
    const choose = () => run('ahi 16 ' + number + suffix + ';ahi-' + suffix);
    if (number || hintAt()?.nword) choose();
    run('aht ' + literal(member) + suffix);
    if (hintAt()?.offset !== member) {
      choose();
      await project.load(editSection(project.save(), '/core/analysis/hints', text =>
        text.replace('\n' + at + '={', line => line + '"toff":' + JSON.stringify(member) + ',')));
    }
    stored = member;
  }
  const after = hintAt();
  if (after?.[field] !== stored) throw new Error('Rizin did not retain the hint.');
  if (shownInstruction(run, at) === plain) {
    throw new Error(edit.kind === 'enum' ? value + ' has no member for ' + digits + '.' : 'Rizin shows ' + digits + ' the same way with this hint.');
  }
  return (before?.nword ?? 0) !== number || Object.values(kinds).some(({ field }) => before?.[field] !== after[field]);
}
