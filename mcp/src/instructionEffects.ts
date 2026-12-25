import { parseNativeJson } from './nativeJson.js';
import { processorPlugins } from './targetFacts.js';

type Run = (command: string) => string;

// a value or an effect in rizin's intermediate code. without an opcode, rizin could not describe that part.
export type Node = { opcode: string | null } & Record<string, unknown>;

export interface InstructionRecord {
  type?: string;
  disasm?: string;
  bytes?: string;
  mnemonic?: string;
  size?: number;
  // set when the instruction behind this one can depend on it, also for loads.
  delay?: number;
  rzil?: Node;
  opex?: { operands?: Operand[] };
}

interface Operand {
  type: string;
  value?: unknown;
  nbits?: number;
  segment?: string;
  base?: string;
  index?: string;
  read?: boolean;
  write?: boolean;
  cond_write?: boolean;
}

// the place of a register, in bits. a part of another one lies inside of it.
interface Register {
  name: string;
  type: number;
  offset: number;
  size: number;
}

export interface RegisterProfile {
  arch: string;
  registers: Map<string, Register>;
  stackPointer?: string;
  programCounter: string;
}

export interface InstructionEffects {
  // the registers whose value it needs and the ones it changes, under their full names.
  reads: string[];
  writes: string[];
  // the ones in writes that only change under a condition.
  conditional: string[];
  memory: ('read' | 'write')[];
  // bytes that the stack pointer moves by, or null when that depends on a value.
  stack: number | null;
  // what the lists leave out.
  missing?: string;
}

export function registerProfile(run: Run): RegisterProfile {
  const { alias_info: roles, reg_info: registers } = parseNativeJson(run('arpj')) as {
    alias_info: { role_str: string; reg: string }[]; reg_info: Register[];
  };
  const role = (name: string) => roles.find(row => row.role_str === name)?.reg;
  return { arch: run('e asm.arch').trim(), registers: new Map(registers.map(row => [row.name, row])), stackPointer: role('SP'), programCounter: role('PC') ?? 'PC' };
}

interface Value {
  bits: number;
  // when it is known. from the stack it is the distance to the stack pointer as it was before the instruction.
  number?: bigint;
  fromStack?: boolean;
}

interface State {
  // names that have a new value on every way to this point.
  written: Set<string>;
  values: Map<string, Value>;
  // the same for memory.
  stored?: boolean;
}

const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && 'opcode' in value;
const same = (a: Value, b?: Value): Value => a.fromStack === b?.fromStack && a.number === b?.number ? a : { bits: a.bits };

function sum(a: Value, b: Value, minus: boolean): Value {
  if (a.number === undefined || b.number === undefined || (b.fromStack && (a.fromStack || minus))) return { bits: a.bits };
  return { bits: a.bits, number: BigInt.asUintN(a.bits, minus ? a.number - b.number : a.number + b.number), fromStack: a.fromStack || b.fromStack };
}

// walks the code of one instruction in the order in which rizin runs it.
function followCode(code: Node, { registers, stackPointer, programCounter }: RegisterProfile) {
  const reads = new Set<string>();
  const writes = new Set<string>();
  // the most bits that one access takes.
  const memory = new Map<'read' | 'write', number>();
  const access = (kind: 'read' | 'write', bits: number) => memory.set(kind, Math.max(memory.get(kind) ?? 0, bits));
  let whole = true;

  function valueOf(node: Node, state: State): Value {
    const part = (key: string) => valueOf(node[key] as Node, state);
    switch (node.opcode) {
      case null:
        whole = false;
        return { bits: 0 };
      case 'bitv':
        return { bits: Number(node.len), number: BigInt(String(node.bits)) };
      case 'var': {
        const name = String(node.value);
        if (registers.has(name) && !state.written.has(name)) reads.add(name);
        return state.values.get(name) ?? { bits: registers.get(name)?.size ?? 0 };
      }
      case '+':
      case '-':
        return sum(part('x'), part('y'), node.opcode === '-');
      case 'ite': {
        const condition = node.condition as Node;
        if (condition.opcode === 'bool') return part(condition.value ? 'x' : 'y');
        part('condition');
        return same(part('x'), part('y'));
      }
      case 'let': {
        const name = String(node.dst);
        return valueOf(node.body as Node, { written: new Set(state.written).add(name), values: new Map(state.values).set(name, part('exp')) });
      }
      case 'cast': {
        const { bits: before, number, fromStack } = part('value');
        const fill = node.fill as Node;
        valueOf(fill, state);
        const bits = Number(node.length);
        if (number === undefined || (fromStack && bits < before)) return { bits };
        const extended = fill.opcode === 'bool' && !fill.value ? number : fill.opcode === 'msb' ? BigInt.asIntN(before, number) : undefined;
        return extended === undefined ? { bits } : { bits, number: BigInt.asUintN(bits, extended), fromStack };
      }
      case 'append':
        return { bits: part('high').bits + part('low').bits };
      case 'load':
      case 'loadw': {
        part('key');
        const bits = Number(node.bits ?? 8);
        access('read', bits);
        return { bits };
      }
    }
    const parts = Object.values(node).filter(isNode).map(child => valueOf(child, state).bits);
    return { bits: Number(node.length ?? parts[0] ?? 0) };
  }

  function apply(node: Node, state: State): void {
    const copy = (): State => ({ written: new Set(state.written), values: new Map(state.values), stored: state.stored });
    const run = (key: string, on = state) => apply(node[key] as Node, on);
    switch (node.opcode) {
      case 'nop':
      case 'empty':
        return;
      case 'seq':
        run('x');
        return run('y');
      case 'set': {
        const name = String(node.dst);
        state.values.set(name, valueOf(node.src as Node, state));
        if (registers.has(name)) writes.add(name);
        state.written.add(name);
        return;
      }
      case 'jmp':
        valueOf(node.dst as Node, state);
        writes.add(programCounter);
        state.written.add(programCounter);
        return;
      case 'store':
      case 'storew':
        valueOf(node.key as Node, state);
        access('write', valueOf(node.value as Node, state).bits);
        state.stored = true;
        return;
      case 'branch': {
        valueOf(node.condition as Node, state);
        const [taken, other] = [copy(), copy()];
        run('true_eff', taken);
        run('false_eff', other);
        state.written = new Set([...taken.written].filter(name => other.written.has(name)));
        state.values = new Map([...taken.values].map(([name, value]) => [name, same(value, other.values.get(name))]));
        state.stored = taken.stored && other.stored;
        return;
      }
      case 'repeat': {
        valueOf(node.condition as Node, state);
        const round = copy();
        run('data_eff', round);
        // it can also run no times at all.
        state.values = new Map([...state.values].map(([name, value]) => [name, same(value, round.values.get(name))]));
        return;
      }
      default:
        // a system call and other jumps to a name have their effects somewhere else.
        whole = false;
    }
  }

  const state: State = { written: new Set(), values: new Map() };
  if (stackPointer) state.values.set(stackPointer, { bits: registers.get(stackPointer)?.size ?? 64, number: 0n, fromStack: true });
  apply(code, state);
  const { bits = 0, number, fromStack } = state.values.get(stackPointer ?? '') ?? {};
  return {
    whole, memory, stored: Boolean(state.stored), reads: [...reads], writes: [...writes], conditional: [...writes].filter(name => !state.written.has(name)),
    stack: !stackPointer || !writes.has(stackPointer) ? 0 : number !== undefined && fromStack ? Number(BigInt.asIntN(bits, number)) : null,
  };
}

const nothing = { reads: [], writes: [], conditional: [], memory: [], stack: 0 };

// rizin runs these x86 instructions once and leaves the counter alone.
const repeated = /^rep\w* (?:movs|stos|lods|scas|cmps|ins|outs)\w*/;
export const instructionName = ({ disasm = '' }: InstructionRecord) => (repeated.exec(disasm) ?? /^(?:lock )?\S*/.exec(disasm)!)[0] || 'this instruction';

export type Coverage = 'whole' | 'part' | 'nothing' | 'none';

// how much of an instruction rizin has code for. nothing is one that changes no register, such as a hint to the processor.
export function coverageOf(record: InstructionRecord, { arch }: RegisterProfile): Coverage {
  const { rzil: code, type } = record;
  const name = instructionName(record);
  // a system call can have the code of an instruction that does nothing.
  const trap = type === 'swi' || type === 'trap' || type === 'io';
  if (!code || code.opcode === 'empty' || code.opcode === 'nop') {
    if (trap) return 'part';
    return code?.opcode === 'nop' || type === 'nop' || /^(?:endbr(?:32|64)|prefetch\w*)$/.test(name) ? 'nothing' : 'none';
  }
  // the model of neg has only one of its flags.
  return trap || repeated.test(name) || (arch === 'x86' && name === 'neg') ? 'part' : 'whole';
}

// a push with the prefix for words moves the stack by two bytes. rizin takes a whole slot for it.
export const pushesWord = ({ mnemonic = '', bytes = '' }: InstructionRecord, { arch, registers, programCounter }: RegisterProfile) =>
  arch === 'x86' && registers.get(programCounter)!.size > 16 && mnemonic.startsWith('push') && /^(?:67|2e|36|3e|26|6[45]|f[023])*66/.test(bytes);

// some decoders tell how an instruction uses each operand.
function operandEffects({ opex }: InstructionRecord) {
  const operands = opex?.operands ?? [];
  if (!operands.some(({ read, write, cond_write }) => read || write || cond_write)) return null;
  const registers = operands.filter(({ type }) => type === 'reg');
  const places = operands.filter(({ type }) => type === 'mem');
  const names = (rows: Operand[]) => [...new Set(rows.map(row => String(row.value)))];
  return {
    ...nothing, stack: null,
    reads: [...new Set([...names(registers.filter(row => row.read)), ...places.flatMap(({ base, index }) => [base, index].filter(name => name !== undefined))])],
    writes: names(registers.filter(row => row.write)),
    memory: (['read', 'write'] as const).filter(use => places.some(row => row[use] || (use === 'write' && row.cond_write))),
  };
}

// what one instruction does to the registers, the memory and the stack pointer. null when rizin does not say.
export function instructionEffects(record: InstructionRecord, profile: RegisterProfile): InstructionEffects | null {
  const coverage = coverageOf(record, profile);
  const name = instructionName(record);
  if (coverage === 'nothing') return nothing;
  if (coverage === 'none') {
    const found = operandEffects(record);
    return found && { ...found, missing: `Rizin has no model of ${name}. These are the registers in its operands, there can be others.` };
  }
  const { whole, memory, reads, writes, conditional, stack } = followCode(record.rzil ?? { opcode: 'nop' }, profile);
  const known = { reads, writes, conditional, memory: [...memory.keys()], stack: pushesWord(record, profile) ? -2 : stack };
  return whole && coverage === 'whole' ? known : { ...known, missing: `Rizin does not describe everything that ${name} does.` };
}

// the most bytes that one read and one write of this instruction take, and whether it always writes.
export function memoryAccess({ rzil: code }: InstructionRecord, profile: RegisterProfile) {
  const { memory, stored } = followCode(code ?? { opcode: 'nop' }, profile);
  const bytes = (kind: 'read' | 'write') => Math.max(1, Math.ceil((memory.get(kind) ?? 0) / 8));
  return { read: bytes('read'), write: bytes('write'), stored };
}

// whether rizin has code for the instructions of the current processor.
export function hasCode(run: Run) {
  return Boolean(processorPlugins(run)[run('e asm.arch').trim()]?.features.includes('I'));
}
