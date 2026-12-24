import type { ByteSource } from '../fileBytes.js';

// what stands at the beginning or the end of a program that a processor starts by itself.
export interface Mark {
  arch: string;
  bits: number;
  bigEndian: boolean;
  cpu?: string;
  base?: number;
  // the processor starts at that place, wherever the addresses in the file lead.
  fixed?: boolean;
  entry?: number;
  // how sure it is, as a number that a reading of the code has to beat.
  worth: number;
  reason: string;
}

const hex = (value: number) => '0x' + value.toString(16);

// the roundest number between two.
function roundest(low: number, high: number) {
  for (let step = 2 ** 31; step >= 1; step /= 2) {
    const value = Math.floor(high / step) * step;
    if (value >= low) return value;
  }
  return high;
}

// a file starts below everything it points to and ends above it.
const around = (targets: number[], size: number) => roundest(Math.max(0, Math.max(...targets) + 1 - size), Math.min(...targets));

function* marksOf(source: ByteSource): Generator<Mark> {
  const { size: length } = source;
  if (length < 64) return;
  const bytes = new Uint8Array(Math.min(length, 1024));
  source.read(0, bytes);
  const view = new DataView(bytes.buffer);
  const tail = new Uint8Array(32);
  source.read(length - 32, tail);
  const end = new DataView(tail.buffer);
  const words = (count: number, big: boolean) => Array.from({ length: Math.min(count, bytes.length >> 2) }, (_, i) => view.getUint32(i * 4, !big));
  const near = (value: number, other: number) => value > 0 && Math.abs(value - other) < length;

  // cortex-m: the first stack, and handlers with the lowest bit set.
  const [stack, ...handlers] = words(16, false);
  const used = handlers.filter(Boolean);
  if (stack >= 0x10000000 && stack <= 0x40000000 && !(stack % 4) && handlers.slice(0, 3).every(Boolean) && used.length > 4
    && used.every((value) => value % 2 === 1 && near(value, handlers[0]))) {
    yield { arch: 'arm', bits: 16, bigEndian: false, cpu: 'cortexm', base: around(used.map((value) => value - 1), length), entry: handlers[0] - 1, worth: 12,
      reason: `It begins with a vector table: the stack at ${hex(stack)} and ${used.length} handlers of a Cortex-M.` };
  }

  for (const big of [false, true]) {
    // arm: eight jumps, or loads from a list behind them.
    const vectors = words(8, big);
    const loads = vectors.flatMap((word, i) => word >>> 12 === 0xe59ff ? [i * 4 + 8 + (word & 0xfff)] : []);
    const jumps = vectors.filter((word) => word >>> 24 === 0xea || word >>> 12 === 0xe59ff);
    if (jumps.length > 5) {
      const targets = loads.flatMap((at) => at + 4 <= bytes.length ? [view.getUint32(at, !big)] : []).filter(Boolean);
      const together = targets.length > 3 && targets.every((value) => near(value, targets[0]));
      yield { arch: 'arm', bits: 32, bigEndian: big, base: together ? around(targets, length) : undefined, worth: 10, reason: `It begins with the ${jumps.length} vectors of an ARM.` };
    }
  }

  // avr: a row of jumps.
  let rows = 0;
  while (rows * 4 + 4 <= bytes.length && view.getUint16(rows * 4, true) === 0x940c && view.getUint16(rows * 4 + 2, true) * 2 < length) rows++;
  let short = 0;
  while (short * 2 + 2 <= bytes.length && view.getUint16(short * 2, true) >>> 12 === 12) short++;
  if (rows > 9 || short > 7) yield { arch: 'avr', bits: 8, bigEndian: false, base: 0, fixed: true, entry: 0, worth: 10, reason: `It begins with ${Math.max(rows, short)} jumps in a row, like the vectors of an AVR.` };

  // the vectors of an msp430 and of a 6502 are the last thing in their memory of 64 KiB.
  if (length <= 0x10000 && !(length % 2)) {
    const from = 0x10000 - length;
    const last = Array.from({ length: 16 }, (_, i) => end.getUint16(i * 2, true));
    const good = last.filter((value) => !(value % 2) && value >= from && value < 0xffe0);
    if (good.length > 3 && good.includes(last[15]) && last.every((value) => good.includes(value) || value === 0xffff)) {
      yield { arch: 'msp430', bits: 16, bigEndian: false, base: from, fixed: true, entry: last[15], worth: 8, reason: `It ends with ${good.length} vectors of an MSP430, which stand at the end of 64 KiB.` };
    } else if (length >= 256 && !(length & length - 1) && last.slice(13).every((value) => value >= from && value < 0xfffa)) {
      yield { arch: '6502', bits: 8, bigEndian: false, base: from, fixed: true, entry: last[14], worth: 1, reason: 'It ends with three vectors of a 6502, which stand at the end of 64 KiB.' };
    }
  }

  // 8051: jumps at fixed places.
  const far = (at: number) => bytes[at] === 2 && bytes[at + 1] * 256 + bytes[at + 2] < length;
  const calls = [3, 11, 19, 27, 35].filter((at) => far(at) || bytes[at] === 0x32).length;
  if (far(0) && calls > 1) yield { arch: '8051', bits: 8, bigEndian: false, base: 0, fixed: true, entry: 0, worth: 6, reason: `It begins with a jump and ${calls} interrupts at the places of an 8051.` };

  // 68000: the stack, the start and the handlers. superh has the first two the other way round.
  const table = words(12, true);
  const rest = table.slice(4);
  for (const [arch, start, top] of [['m68k', table[1], table[0]], ['sh', table[0], table[1]]] as const) {
    if (start % 2 || top % 2 || !top || near(top, start) || rest.filter((value) => !(value % 2) && near(value, start)).length < 7) continue;
    yield { arch, bits: 32, bigEndian: true, base: around([start, ...rest.filter((value) => near(value, start))], length), entry: start, worth: 6,
      reason: `It begins with a stack at ${hex(top)}, a start and a row of handlers, like the vectors of a ${arch === 'sh' ? 'SuperH' : '68000'}.` };
  }

  // tricore: the header that its boot rom looks for.
  const start = view.getUint32(0, true);
  if (view.getUint16(6, true) === 0xb359 && [0x80, 0xa0].includes(start >>> 24)) {
    yield { arch: 'tricore', bits: 32, bigEndian: false, base: (start & 0xff000000) >>> 0, entry: start, worth: 12, reason: 'It begins with the boot header of a TriCore.' };
  }

  if (bytes.length > 511 && view.getUint16(510, true) === 0xaa55 && [0xeb, 0xe9, 0xea, 0xfa, 0xfc, 0x31, 0x33, 0x8c, 0x0e, 0xb8, 0xbc].includes(bytes[0])) {
    yield { arch: 'x86', bits: 16, bigEndian: false, base: 0x7c00, fixed: true, entry: 0x7c00, worth: 10, reason: 'It is marked as a boot sector, which a PC loads at 0x7c00.' };
  }
  if (view.getUint16(0, true) === 0xaa55 && bytes[2] && bytes[2] * 512 <= length) {
    yield { arch: 'x86', bits: 16, bigEndian: false, base: 0, fixed: true, entry: 3, worth: 10, reason: 'It is marked as an extension of a PC BIOS.' };
  }
  if (!(length % 4096)) {
    const top = length > 0x100000 ? 2 ** 32 : 0x100000;
    const reset = tail.subarray(16);
    if (reset[0] === 0xea && reset[4] >= 0xe0 || reset[0] === 0xe9 || reset[2] === 0xe9 && [0x9090, 0x0f09].includes(reset[0] * 256 + reset[1])) {
      yield { arch: 'x86', bits: 16, bigEndian: false, base: top - length, fixed: true, entry: top - 16, worth: 8, reason: 'A jump stands 16 bytes before its end, where a PC starts.' };
    }
    const jump = end.getUint32(28);
    if ((jump & 0xfe000003) >>> 0 === 0x4a000000) {
      yield { arch: 'ppc', bits: 32, bigEndian: true, base: 2 ** 32 - length, fixed: true, entry: 2 ** 32 - 4, worth: 4, reason: 'It ends with a jump back, where a PowerPC starts.' };
    }
  }
}

export const findMarks = (source: ByteSource) => [...marksOf(source)];
