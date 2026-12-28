// evaluated-programs.json holds what a processor, QEMU, mspdebug and sim65 leave in registers and memory.
// written by semantics/programs.cjs of rzwasi.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const targets = {
  'x86-64': ['x86', 64], 'x86-32': ['x86', 32], arm: ['arm', 32], thumb: ['arm', 16], aarch64: ['arm', 64],
  'mips-32-be': ['mips', 32, true], 'mips-32-le': ['mips', 32], 'mips-32r6-be': ['mips', 32, true, 'mips32r6'],
  'mips-64-be': ['mips', 64, true], 'mips-64-le': ['mips', 64], 'mips-64r6-be': ['mips', 64, true, 'mips64r6'],
  'ppc-32-be': ['ppc', 32, true], 'ppc-64-be': ['ppc', 64, true], 'ppc-64-le': ['ppc', 64], 'riscv-32': ['riscv', 32, false, 'sifive-e76'], 'riscv-64': ['riscv', 64, false, 'sifive-u74'], msp430: ['msp430', 16], 6502: ['6502', 8],
};
const byteAt = at => { const mixed = Math.imul(at, 0x9e3779b1) >>> 0; return (mixed >>> 13 ^ mixed >>> 24) & 255; };
const blocks = { msp430: [[0x2000, 32], [0x2f00, 0x140]], 6502: [[0x100, 256], [0x2000, 32]] };

test('programs leave what a processor or an emulator leaves', { skip: needs('RZWEB_WASM_DIR'), timeout: 300000 }, async t => {
  const { root, call } = await workspace(t);
  const programs = JSON.parse(await readFile(new URL('evaluated-programs.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(programs).sort(), Object.keys(targets).sort());
  for (const [name, { code, steps, registers, after, writes }] of Object.entries(programs)) await t.test(name, async () => {
    const [arch, bits, bigEndian = false, cpu] = targets[name];
    const address = blocks[name] ? '0x1000' : '0x10000';
    const path = join(root, name);
    await writeFile(path, Buffer.from(code, 'hex'));
    const { context_id } = await call('context_create', { path, target: { arch, bits, bigEndian, cpu, base: address } });
    const memory = (blocks[name] ?? [[0x20000, 0x140]]).map(([start, size]) => ({ address: '0x' + start.toString(16), bytes: Buffer.from(Array.from({ length: size }, (_, at) => byteAt(start + at))).toString('hex') }));
    const found = await call('evaluate_instructions', { context_id, address, registers: Object.entries(registers).map(([key, value]) => ({ name: key, value })), memory, steps });
    assert.equal(found.steps.length, steps, found.reason);
    const { rip, eip, pc, ...others } = after;
    assert.equal(Number(found.next), Number(rip ?? eip ?? pc));
    const changed = Object.fromEntries(found.registers.filter(row => row.before !== row.after).map(row => [row.name, row.after]));
    for (const key of ['rip', 'eip', 'pc']) delete changed[key];
    assert.deepEqual(changed, others);
    const bytes = {};
    for (const access of found.steps.flatMap(step => step.memory)) if (access.kind === 'write') {
      const digits = Buffer.from(BigInt(access.value).toString(16).padStart(access.bytes * 2, '0'), 'hex');
      (bigEndian ? digits : digits.reverse()).forEach((byte, at) => { bytes['0x' + (Number(access.address) + at).toString(16)] = byte; });
    }
    assert.deepEqual(Object.fromEntries(Object.entries(bytes).filter(([at, byte]) => byte !== byteAt(Number(at)))), Object.fromEntries(Object.entries(writes).map(([at, byte]) => [at, parseInt(byte, 16)])));
  });
});
