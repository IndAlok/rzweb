import { addressValue, type Address } from '@/lib/rizin/analysisModel';
import { byteCount } from '../../../mcp/src/changeLog';
import type { InstructionEffects } from '../../../mcp/src/instructionEffects';

export interface Bit { on: boolean; fixed: boolean }

const byteAt = (hex: string, i: number) => parseInt(hex.slice(i * 2, i * 2 + 2), 16);

// the bits of an instruction, byte after byte. fixed ones say which instruction it is, the others are its operands.
export function bitsOf(bytes: string, mask: string): Bit[][] {
  if (!/^(?:[a-f0-9]{2})+$/i.test(bytes)) return [];
  return Array.from({ length: bytes.length / 2 }, (_, i) => {
    const [value, kept] = [byteAt(bytes, i), /^[a-f0-9]{2}$/i.test(mask.slice(i * 2, i * 2 + 2)) ? byteAt(mask, i) : 0xff];
    return Array.from({ length: 8 }, (_, bit) => ({ on: (value >> (7 - bit) & 1) === 1, fixed: (kept >> (7 - bit) & 1) === 1 }));
  });
}

const whole = (value: unknown): bigint | null =>
  typeof value === 'number' && Number.isSafeInteger(value) ? BigInt(value) : typeof value === 'string' && /^-?\d+$/.test(value) ? BigInt(value) : null;

export interface Operand { value: bigint; displacement: boolean }

// the numbers in an instruction, each once. what is added to a register says nothing about a place.
export function operandValues(record: Record<string, unknown>): Operand[] {
  const opex = record.opex as { operands?: { type?: string; value?: unknown; disp?: unknown; base?: string; index?: string }[] } | undefined;
  const operands = opex?.operands ?? [];
  const found = new Map<bigint, Operand>();
  const add = (number: unknown, displacement = false) => {
    const value = whole(number);
    if (value && !found.has(value)) found.set(value, { value, displacement });
  };
  [record.jump, record.ptr, record.val].forEach(number => add(number));
  for (const { type, value, disp, base, index } of operands) {
    if (type === 'imm') add(value);
    if (type === 'mem') add(disp, !!(base || index));
  }
  return [...found.values()].slice(0, 4);
}

// with its sign, as the listing writes it.
export const signedHex = (value: bigint) => value < 0n ? '-0x' + (-value).toString(16) : '0x' + value.toString(16);

// what an instruction does to registers, memory and the stack, in words.
export const effectWords = ({ reads, writes, conditional, memory, stack, missing }: InstructionEffects) => ({
  reads: reads.join(', '),
  changes: writes.map(name => name + (conditional.includes(name) ? ' (under a condition)' : '')).join(', '),
  memory: memory.map(kind => kind === 'read' ? 'read' : 'written').join(', '),
  stack: stack === null ? missing ? 'unknown' : 'depends on a value' : stack ? (stack > 0 ? '+' : '') + byteCount(stack) : 'unchanged',
});

export interface Forms { hex: string; decimal: string; signed?: string; text?: string }

// a number the ways it can be meant. bits is the width of an address in this file.
export function formsOf(value: bigint, bits: number): Forms {
  const raw = BigInt.asUintN(bits, value);
  const width = [8, 16, 32, 64].find(size => raw >> BigInt(size) === 0n) ?? 64;
  const signed = BigInt.asIntN(width, raw);
  const bytes = raw.toString(16).padStart(Math.ceil(raw.toString(16).length / 2) * 2, '0').match(/../g)!.map(pair => parseInt(pair, 16));
  const printable = bytes.length > 0 && bytes.every(byte => byte >= 0x20 && byte < 0x7f);
  return {
    hex: '0x' + raw.toString(16),
    decimal: raw.toString(),
    ...(signed < 0n && { signed: signed.toString() }),
    ...(printable && { text: String.fromCharCode(...bytes) }),
  };
}

// the value as an address, when one of the sections holds it.
export function pointsInto(value: bigint, sections: readonly { vaddr: Address; vsize?: number; size: number }[]): Address | null {
  for (const { vaddr, vsize, size } of sections) {
    const start = addressValue(vaddr);
    if (start === null || BigInt(start) === 0n) continue;
    if (value >= BigInt(start) && value < BigInt(start) + BigInt(vsize || size)) return addressValue(value.toString());
  }
  return null;
}
