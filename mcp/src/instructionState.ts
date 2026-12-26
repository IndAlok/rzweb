import { byteCount } from './changeLog.js';
import { coverageOf, instructionEffects, instructionName, memoryAccess, pushesWord, registerProfile, type InstructionRecord, type RegisterProfile } from './instructionEffects.js';
import { address64, isMapped, requireAddress, type Address } from './location.js';
import { list, parseNativeJson } from './nativeJson.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export const mostSteps = 256;
// the processors whose steps are tested. rizin has models for more, but some of them leave out that instructions overlap.
export const evaluated = ['x86', 'arm', 'mips', 'ppc', 'msp430', '6502'];
const mostBlocks = 16;
const mostBytes = 65536;
const stackBytes = 65536;
// room for what a function reads above the stack pointer.
const aboveStack = 0x1000;

export interface StartState {
  address: Address;
  // every other register starts at zero.
  registers?: { name: string; value: Address }[];
  // bytes in hex, or a number of zeros. they cover what the file has at that place.
  memory?: { address: Address; bytes?: string; size?: number }[];
  steps?: number;
}

interface MemoryAccess {
  kind: 'read' | 'write';
  address: string;
  bytes: number;
  value: string;
}

export interface EvaluatedStep {
  address: string;
  instruction: string;
  // the registers that have another value now.
  changes: Record<string, string>;
  memory: MemoryAccess[];
}

export interface EvaluatedCode {
  address: string;
  steps: EvaluatedStep[];
  // those that were given, read or changed.
  registers: { name: string; before: string; after: string }[];
  // read before the code set them, and not given.
  assumed: string[];
  // zeros for the stack, when the stack pointer was not given.
  stack?: { address: string; bytes: number };
  // the instruction that did not run any more, and why.
  next: string;
  reason: string;
}

interface Event {
  type: string;
  name?: string;
  address?: string;
  value?: string;
  new?: string;
  exception?: string;
}

type Values = Map<string, bigint>;

const hex = (value: bigint) => '0x' + value.toString(16);
const refuse = (message: string) => new ToolError('invalid-argument', message);

function checkMemory(blocks: NonNullable<StartState['memory']>) {
  if (blocks.length > mostBlocks) throw refuse(`Give up to ${mostBlocks} blocks of memory.`);
  return blocks.map(({ address, bytes = '', size }) => {
    const at = address64(address);
    if (!at) throw refuse(`${address} is no address. Write it in decimal, or in hexadecimal with 0x.`);
    const data = bytes.replace(/\s+/g, '');
    if (!/^(?:[0-9a-f]{2})*$/i.test(data)) throw refuse(`The bytes for ${at} are no pairs of hex digits.`);
    const count = size ?? data.length / 2;
    if (!Number.isInteger(count) || count < 1 || count > mostBytes || data.length / 2 > count) {
      throw refuse(`Give 1 to ${mostBytes.toLocaleString('en-US')} bytes for ${at}.`);
    }
    if (BigInt(at) + BigInt(count) > 0xffffffffffffffffn) throw refuse(`The block at ${at} goes beyond the last address.`);
    return { at, count, data };
  });
}

// a free range for the stack. none for a processor whose stack has a fixed place.
function addStack(run: Run, { registers, stackPointer }: RegisterProfile) {
  if (!stackPointer || registers.get(stackPointer)!.size < 32) return undefined;
  const maps = list(run, 'omlj') as { from: Address; to: Address }[];
  let at = 0x7ffe0000n;
  while (at > 0n && maps.some(({ from, to }) => BigInt(from) < at + BigInt(stackBytes) && BigInt(to) > at)) at -= 0x100000n;
  if (at <= 0n) return undefined;
  run(`o malloc://${stackBytes} ${hex(at)}`);
  return { address: hex(at), bytes: stackBytes };
}

function machineValues(run: Run): Values {
  const values = parseNativeJson(run('aezvj')) as Record<string, string | boolean>;
  return new Map(Object.entries(values).filter(([name]) => name !== 'PC').map(([name, value]) => [name, BigInt(value)]));
}

// the variable of the machine that holds a register, and where in it.
function holderOf(name: string, { registers }: RegisterProfile, values: Values) {
  const wanted = registers.get(name);
  const found = values.has(name) ? wanted : wanted && [...registers.values()].find(row => values.has(row.name) && row.type === wanted.type
    && row.offset <= wanted.offset && row.offset + row.size >= wanted.offset + wanted.size);
  return wanted && found && { name: found.name, shift: BigInt(wanted.offset - found.offset), size: wanted.size };
}

// what rizin computes differently from a processor. the instructions of common programs were run on both, as 32-bit and as 64-bit code.
function wrongOnX86(record: InstructionRecord, profile: RegisterProfile, before: Values, after: Values, version = '0.9.1') {
  const { registers, programCounter } = profile;
  const full = instructionName(record);
  const wrong = `Rizin computes a wrong result for ${full}.`;
  const name = full.replace(/^\w+ /, '');
  const operands = record.opex?.operands ?? [];
  const [first, second] = operands;
  const code = registers.get(programCounter)!.size;
  const segment = operands.find(({ segment }) => segment === 'fs' || segment === 'gs')?.segment;
  if (segment) return `Rizin does not know where the segment ${segment} starts.`;
  if (name.startsWith('f')) return `Rizin computes wrong results for x87 instructions such as ${name}.`;
  // the frame is read from the wrong place, not all flags are pushed, and so on.
  if (/^(?:leave|pushf[dq]?)$/.test(name) || (code < 64 && /^cmps[bwd]$/.test(name))) return wrong;
  // rizin 0.10 divides, rotates and extends as a processor does.
  const older = version.startsWith('0.9.');
  if (older && /^(?:cbw|idiv|rc[lr])$/.test(name)) return wrong;
  const held = (part: string) => before.get('r' + part) ?? before.get('e' + part)!;
  // the result is mixed with the old numbers, which only small ones survive.
  if (older && name === 'div' && (first.nbits === 8 ? held('ax') & 0xff00n : first.nbits === 16 ? held('dx') & 0xffffn : held('dx') || held('ax') >> 16n)) return wrong;
  // a change of the lowest bits of r8 to r15 clears the others.
  if (operands.some(({ value, write, cond_write }) => (write || cond_write) && /^r\d+[bw]$/.test(String(value)))) return wrong;
  // an address register that is narrower than the code is read as a whole.
  if (operands.some(({ base, index }) => [base, index].some(register => register && registers.get(register)?.size !== code))) return wrong;
  if (pushesWord(record, profile)) return wrong;
  // a short negative number is not extended.
  const number = operands[operands.length - 1];
  if (/^(?:or|adc|sbb|push)$/.test(name) && number?.type === 'imm') {
    const width = name === 'push' ? code : first.nbits!;
    if (number.nbits! < width && BigInt(String(number.value)) >> BigInt(number.nbits! - 1)) return wrong;
  }
  // a shift by nothing changes the carry flag.
  if (name === 'shl' && !((second.type === 'imm' ? BigInt(String(second.value)) : held('cx')) & (first.nbits === 64 ? 63n : 31n))) return wrong;
  // a word clears nothing around it, and a double word clears the other half of the register.
  if (name === 'lea' && first.nbits === 16) return wrong;
  const whole = String(first?.value).replace(/^e/, 'r').replace(/^(r\d+)d$/, '$1');
  return /^(?:lea|cmov\w+)$/.test(name) && first.nbits === 32 && (after.get(whole) ?? 0n) > 0xffffffffn ? wrong : undefined;
}

const likely = /^b(?:eqz?|nez?|[lg][et]z(?:al)?|c[12][ft])l$/;

// the closest hint below an address tells which kind of arm code it is.
function isThumb(run: Run, at: Address) {
  const hints = (list(run, 'ahlj') as { addr: Address; bits?: number }[]).filter(({ addr, bits }) => bits && BigInt(addr) <= BigInt(at));
  const [closest] = hints.sort((a, b) => Number(BigInt(b.addr) - BigInt(a.addr)));
  return (closest?.bits ?? Number(run('e asm.bits'))) === 16;
}

// runs instructions on the machine that rizin emulates. it changes registers, maps and settings of the engine,
// so it belongs in a copy of the project that is thrown away afterwards.
export function evaluateInstructions(run: Run, { address, registers = [], memory = [], steps: limit = 32 }: StartState, version?: string): EvaluatedCode {
  const start = requireAddress(address);
  if (!Number.isInteger(limit) || limit < 1 || limit > mostSteps) throw refuse(`Run 1 to ${mostSteps} steps.`);
  const profile = registerProfile(run);
  const { arch, programCounter, stackPointer } = profile;
  // the machine for 16-bit code finds nothing above the first 64 KiB.
  const processor = arch === 'x86' && profile.registers.get(programCounter)!.size === 16 ? '16-bit x86' : arch;
  if (!evaluated.includes(processor)) throw new ToolError('unsupported', `Code can be evaluated for ${evaluated.join(', ')}, not for ${processor}.`);
  const blocks = checkMemory(memory);
  run('e io.cache=true');
  run('e rzil.step.events.read=true');
  for (const { at, count } of blocks) run(`o malloc://${count} ${at}`);
  run('aezi @ ' + start);
  const blank = machineValues(run);
  const set = registers.map(({ name, value: text }) => {
    const value = address64(text);
    const holder = holderOf(name, profile, blank);
    if (name === programCounter) throw refuse('The address decides where the code starts.');
    if (!holder) throw refuse(`The machine has no register named ${name}.`);
    if (registers.filter(row => row.name === name).length > 1) throw refuse(`${name} has two values.`);
    if (!value) throw refuse(`${name} takes a decimal number, or a hexadecimal one with 0x, up to 64 bits.`);
    if (BigInt(value) >> BigInt(holder.size)) throw refuse(`${name} holds ${holder.size === 1 ? '1 bit' : holder.size + ' bits'}.`);
    return { name, value, holder };
  });
  const given = new Set(set.map(({ holder }) => holder.name));
  const stack = stackPointer && given.has(stackPointer) ? undefined : addStack(run, profile);
  // for some processors rizin runs code of its own when memory is opened.
  for (const { at, data } of blocks) if (data) run(`wx ${data} @ ${at}`);
  run('ara0');
  for (const { name, value } of set) run(`ar ${name}=${value}`);
  if (stack) run(`ar ${stackPointer}=${hex(BigInt(stack.address) + BigInt(stackBytes - aboveStack))}`);
  run('aezi @ ' + start);
  const before = machineValues(run);
  for (const { name, value, holder } of set) {
    if (BigInt.asUintN(holder.size, before.get(holder.name)! >> holder.shift) !== BigInt(value)) throw new Error(`Rizin did not take the value for ${name}.`);
  }

  const maps = list(run, 'omlj');
  const known = new Set([...given, ...stack ? [stackPointer!] : []]);
  const used = new Set(given);
  const assumed = new Set<string>();
  const steps: EvaluatedStep[] = [];
  // 32-bit arm has two kinds of code.
  const mixed = arch === 'arm' && profile.registers.get(programCounter)?.size === 32;
  let thumb = mixed && isThumb(run, start);
  let values = before;
  let at = start;
  // where a mips branch leads once the instruction behind it has run.
  let afterSlot: string | undefined;

  // runs one instruction, or answers why the state before it is the last one that counts.
  function step(): string | undefined {
    if (steps.length && !BigInt(at)) return 'The code went to address 0. A return address that was not given is zero.';
    if (!isMapped(maps, at, 1, 'x')) return `No code is mapped at ${at}.`;
    const [record] = list(run, 'aoj 1 @ ' + at) as InstructionRecord[];
    // behind the end of a map rizin reads ff.
    if (!record?.size || record.mnemonic === 'invalid' || !isMapped(maps, at, record.size, 'x')) return `The bytes at ${at} are no instruction.`;
    const name = instructionName(record);
    if (coverageOf(record, profile) === 'none') return `Rizin has no model of ${name}.`;
    const { missing } = instructionEffects(record, profile)!;
    if (missing) return missing;

    let events: Event[];
    try {
      events = list(run, 'aezsej 1') as Event[];
    } catch (error) {
      const lacking = /value of variable "(\w+)" of kind global failed/.exec(String(error))?.[1];
      if (!lacking) throw error;
      return `${name} needs ${lacking}, a register that Rizin does not have for this processor.`;
    }
    if (!events.length) return `Rizin could not run ${name}.`;
    // rizin does nothing then.
    if (arch === 'x86' && /^i?div$/.test(name) && !events.some(({ type }) => type === 'var_write')) return `${name} divides by zero, or its result is too large for the register.`;
    const after = new Map(values);
    for (const { type, name, new: value } of events) if (type === 'var_write') after.set(name!, BigInt(value!));
    const wrong = arch === 'x86' && wrongOnX86(record, profile, values, after, version);
    if (wrong) return wrong;

    const sizes = memoryAccess(record, profile);
    const accesses: MemoryAccess[] = [];
    // the first of them is the way to the instruction behind this one.
    const places = events.filter(({ type }) => type === 'pc_write').map(event => event.new!);
    for (const event of events) {
      if (event.type === 'exception') return `${name} raised an exception: ${event.exception}.`;
      if (event.type === 'var_read' && !known.has(event.name!)) assumed.add(event.name!);
      if (event.type === 'var_write') known.add(event.name!);
      if (event.type === 'var_read' || event.type === 'var_write') used.add(event.name!);
      if (event.type !== 'mem_read' && event.type !== 'mem_write') continue;
      const kind = event.type === 'mem_read' ? 'read' : 'write';
      const [place, bytes] = [event.address!, sizes[kind]];
      if (!isMapped(maps, place, bytes, kind === 'read' ? 'r' : 'w')) {
        return `${name} ${kind}s ${byteCount(bytes)} at ${place}, where no ${kind === 'read' ? 'readable' : 'writable'} memory is mapped.`;
      }
      accesses.push({ kind, address: place, bytes, value: event.value ?? event.new! });
    }
    // a write behind the last address leaves no event.
    if (sizes.stored && !accesses.some(({ kind }) => kind === 'write')) return `${name} writes to memory that is not mapped.`;

    const changes = Object.fromEntries([...after].filter(([register, value]) => value !== values.get(register)).map(([register, value]) => [register, hex(value)]));
    steps.push({ address: at, instruction: String(record.disasm), changes, memory: accesses });
    values = after;
    const jumped = places.length > 1;
    const reached = places[places.length - 1];
    let next = reached;
    if (mixed && jumped) {
      // a target from a register or from memory says with its lowest bit which kind of code it is.
      // rizin 0.10 clears that bit on the way, but the value that it read still has it.
      const source = events.filter(({ type, value }) => /^(?:var|mem)_read$/.test(type) && value && (BigInt(value) | 1n) === (BigInt(next) | 1n)).pop();
      const odd = (BigInt(source?.value ?? next) & 1n) === 1n;
      if (name.startsWith('blx') && record.opex?.operands?.[0]?.type === 'imm') thumb = !thumb;
      else if (odd || /^(?:bl?x|pop|ldm|ldr)/.test(name)) thumb = odd;
      next = hex(BigInt(next) & ~1n);
      run(`ahb ${thumb ? 16 : 32} @ ${next}`);
    }
    if (afterSlot) [next, afterSlot] = [afterSlot, undefined];
    else if (arch === 'mips' && record.delay && jumped) [next, afterSlot] = [places[0], next];
    // a likely branch that is not taken leaves out the instruction behind it.
    else if (arch === 'mips' && likely.test(name) && !jumped) next = hex(BigInt(next) + 4n);
    if (next !== reached) run(`ar ${programCounter}=${next}`);
    at = next;
    return undefined;
  }

  let reason: string | undefined;
  while (!reason) reason = steps.length === limit ? `The limit of ${limit === 1 ? '1 step' : limit + ' steps'} is reached.` : step();
  const row = (name: string) => ({ name, before: hex(before.get(name)!), after: hex(values.get(name)!) });
  return { address: start, steps, registers: [...used].filter(name => before.has(name)).map(row), assumed: [...assumed], stack, next: at, reason };
}
