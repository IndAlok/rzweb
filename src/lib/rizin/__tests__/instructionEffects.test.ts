import { resolve } from 'node:path';
import { expect, onTestFinished } from 'vitest';
import type { InstructionEffects } from '../../../../mcp/src/instructionEffects';
import { registerProfile } from '../../../../mcp/src/instructionEffects';
import { parseNativeJson } from '../nativeJson';
import { fixture, fixtures, later, parity, reference, startSession, withEngine } from './engine';

async function opened(file: Parameters<Awaited<ReturnType<typeof startSession>>['open']>[0]) {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open(file, { noAnalysis: true, enableCache: false });
  return session;
}
const effectsAt = (session: Awaited<ReturnType<typeof opened>>, address: string) =>
  session.describeInstruction(address)!.effects as InstructionEffects;

// here the official machine compares a register with itself.
const misread: Record<string, { reads: string[]; official: string[] }> = later ? { 'slt at, at, v0': { reads: ['at', 'v0'], official: ['at'] } } : {};

parity('names what every instruction does on the official machine', async () => {
  for (const name of ['tiny', 'arm.o', 'thumb.o', 'a64.o', 'mips.o', 'ppc.o']) {
    const session = await opened({ name, data: fixture(name) });
    const { registers, stackPointer: sp, programCounter } = registerProfile(session['annotationCommand']);
    const { vaddr, size } = parseNativeJson(await session.executeCommand('iSj')).find((row: { name: string }) => row.name === '.text');
    const found: { at: string; text: string; effects: InstructionEffects }[] = [];
    for (let at = vaddr; at < vaddr + size;) {
      const { record, effects } = session.describeInstruction('0x' + at.toString(16))!;
      if ('reads' in effects && !effects.missing) found.push({ at: '0x' + at.toString(16), text: String(record.disasm), effects });
      at += Number(record.size);
    }
    expect(found.length, name).toBeGreaterThan(3);

    const flags = [...registers.values()].filter(({ size }) => size === 1).map(flag => flag.name);
    // a store is reported only when its address is usable.
    const wide = [...registers.values()].filter(({ size }) => size === registers.get(sp!)!.size);
    const answers = reference(resolve(fixtures!, name), found.flatMap(({ at }) => [0, 1].flatMap(bit => [
      `s ${at};aezi;${wide.map(({ name }) => `ar ${name}=0x3000`).join(';')};ar ${programCounter}=${at};${flags.map(flag => `ar ${flag}=${bit}`).join(';')}`, 'aezsej 1', 'ar ' + sp,
    ])), ['-e', 'io.cache=true', '-e', 'rzil.step.events.read=true']);
    found.forEach(({ text, effects }, i) => {
      const seen = { reads: new Set<string>(), memory: new Set<string>() };
      for (const bit of [0, 1]) {
        const [events, after] = answers.slice((i * 2 + bit) * 3 + 1);
        const written = new Set<string>();
        for (const { type, name: register } of parseNativeJson(events) as { type: string; name: string }[]) {
          if (type === 'var_read' && !written.has(register)) seen.reads.add(register);
          if (type === 'var_write') written.add(register);
          if (type.startsWith('mem_')) seen.memory.add(type.slice(4));
        }
        // the first pc write is just the step to the next instruction.
        if (events.split('"pc_write"').length > 2) written.add(programCounter);
        expect(effects.writes, text).toEqual(expect.arrayContaining([...written]));
        expect([...written], text).toEqual(expect.arrayContaining(effects.writes.filter(register => !effects.conditional.includes(register))));
        if (effects.stack !== null) expect(Number(BigInt.asIntN(registers.get(sp!)!.size, BigInt(after.split(' = ')[1]))) - 0x3000, text).toBe(effects.stack);
      }
      const { reads, official } = misread[text] ?? { reads: effects.reads, official: effects.reads };
      expect([...effects.reads].sort(), text).toEqual([...reads].sort());
      expect([...seen.reads].sort(), text).toEqual([...official].sort());
      expect([...seen.memory].sort(), text).toEqual([...effects.memory].sort());
    });
    await session.close();
  }
});

withEngine('says what an instruction does only sometimes, and what rizin leaves out', async () => {
  const code = {
    'cmovz rax, rbx': '480f44c3', 'ret 0x08': 'c20800', 'mov rsp, rax': '4889c4', leave: 'c9', endbr64: 'f30f1efa', 'setz al': '0f94c0', 'int 0x80': 'cd80', 'rep stosb': 'f3aa',
    ret: 'f3c3', 'neg eax': 'f7d8', 'push bx': '6653', 'push fs': '0fa0',
  };
  const data = Uint8Array.from(Buffer.from(Object.values(code).map(hex => hex.padEnd(32, '90')).join(''), 'hex'));
  const session = await opened({ name: 'code.bin', data, target: { arch: 'x86', bits: 64, bigEndian: false, base: '0x1000' } });
  const nothing = { reads: [], writes: [], conditional: [], memory: [], stack: 0 };
  const expected = {
    // cmov always writes, the old value when false.
    'cmovz rax, rbx': later ? { ...nothing, reads: ['zf', 'rbx', 'rax'], writes: ['rax'] } : { ...nothing, reads: ['zf', 'rbx'], writes: ['rax'], conditional: ['rax'] },
    'ret 0x08': { ...nothing, reads: ['rsp'], writes: ['rsp', 'rip'], memory: ['read'], stack: 16 },
    'mov rsp, rax': { ...nothing, reads: ['rax'], writes: ['rsp'], stack: null },
    leave: { ...nothing, reads: ['rbp'], writes: ['rsp', 'rbp'], memory: ['read'], stack: null },
    endbr64: nothing,
    'setz al': later ? { ...nothing, reads: ['rax', 'zf'], writes: ['rax'] }
      : { ...nothing, writes: ['al'], stack: null, missing: 'Rizin has no model of setz. These are the registers in its operands, there can be others.' },
    'int 0x80': { ...nothing, missing: `int ${later ? 'raises an interrupt, and its handler' : 'calls the operating system, which'} decides what changes.` },
    'rep stosb': later ? { ...nothing, reads: ['rcx', 'rdi', 'rax', 'df'], writes: ['rdi', 'rcx', 'rip'], conditional: ['rdi', 'rcx', 'rip'], memory: ['write'] }
      : { ...nothing, reads: ['rdi', 'rax', 'df'], writes: ['rdi'], memory: ['write'], missing: 'Rizin does not describe everything that rep stosb does.' },
    ret: { ...nothing, reads: ['rsp'], writes: ['rsp', 'rip'], memory: ['read'], stack: 8 },
    'neg eax': later ? { ...nothing, reads: ['rax'], writes: ['rax', 'cf', 'of', 'af', 'pf', 'zf', 'sf'] }
      : { ...nothing, reads: ['rax'], writes: ['cf', 'rax'], missing: 'Rizin does not describe everything that neg does.' },
    'push bx': { ...nothing, reads: ['rsp', 'rbx'], writes: ['rsp'], memory: ['write'], stack: -2 },
    'push fs': { ...nothing, reads: ['rsp', 'fs'], writes: ['rsp'], memory: ['write'], stack: -8 },
  };
  Object.keys(code).forEach((text, i) => {
    const { record, effects } = session.describeInstruction('0x' + (0x1000 + i * 16).toString(16))!;
    expect(record.disasm).toBe(text);
    expect(effects, text).toEqual(expected[text as keyof typeof expected]);
  });
  await session.close();
  const other = await opened({ name: 'rv.o', data: fixture('rv.o') });
  const { vaddr } = parseNativeJson(await other.executeCommand('iSj')).find((row: { name: string }) => row.name === '.text');
  const missing = { missing: 'Not available for this architecture.' };
  expect(effectsAt(other, '0x' + vaddr.toString(16))).toEqual(later ? { ...nothing, reads: ['a0'], writes: ['a0'] } : missing);
  await other.close();
  const z80 = await opened({ name: 'z80.bin', data: Uint8Array.from([0x3e, 1, 0xc9]), target: { arch: 'z80', bits: 8, bigEndian: false, base: 0 } });
  expect(effectsAt(z80, '0x0')).toEqual(missing);
  await z80.close();
});
