import { elf } from '../../scripts/known-builds.mjs';

// an x86-64 executable with one long symbol for every 16 byte function.
export function program(count) {
  const number = Buffer.alloc(4);
  return Buffer.from(elf(Array.from({ length: count }, (_, i) => {
    number.writeUInt32LE(i);
    return [('work_' + i + '_').padEnd(260, 'x'), 'b8' + number.toString('hex') + 'c3'];
  })));
}
