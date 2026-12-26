import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { evaluateInstructions, type StartState } from '../../../../mcp/src/instructionState';
import { readStart } from '../evaluate';
import { parseNativeJson } from '../nativeJson';
import type { RizinFile } from '../rizinProtocol';
import { fixture, fixtures, later, parity, reference, startSession, withEngine } from './engine';

async function opened(file: RizinFile) {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open(file, { noAnalysis: true, enableCache: false });
  return session;
}
const raw = (code: string, arch = 'x86', bits = 64, bigEndian = false): RizinFile =>
  ({ name: 'code.bin', data: Uint8Array.from(Buffer.from(code.replace(/ /g, ''), 'hex')), target: { arch, bits, bigEndian, base: '0x1000' } });

const named = (values: Record<string, string>) => Object.entries(values).map(([name, value]) => ({ name, value }));
const x86 = {
  // mov eax, 5; add eax, 7; push rax; mov rbx, [rsp]; mov [rdi], ebx; cpuid
  file: raw('b805000000 83c007 50 488b1c24 891f 0fa2'),
  start: { address: '0x1000', registers: named({ rdi: '0x70000' }), memory: [{ address: '0x70000', size: 16 }] },
};
const samples: { file: RizinFile; start: StartState; steps: string[]; end: Record<string, string>; reason: string }[] = [
  {
    ...x86, steps: ['mov eax, 0x05', 'add eax, 0x07', 'push rax', 'mov rbx, qword [rsp]', 'mov dword [rdi], ebx'],
    end: { rdi: '0x70000', rax: '0xc', rbx: '0xc', rsp: '0x7ffeeff8' }, reason: 'Rizin has no model of cpuid.',
  },
  {
    // push 5; call 0x100b; add esp, 4; ret; mov eax, [esp + 4]; imul eax, eax; ret
    file: raw('6a05 e804000000 83c404 c3 8b442404 0fafc0 c3', 'x86', 32), start: { address: '0x1000' },
    steps: ['push 0x05', 'call 0x100b', 'mov eax, dword [esp+0x04]', 'imul eax, eax', 'ret', 'add esp, 0x04', 'ret'],
    end: { eax: '0x19', esp: '0x7ffef004' }, reason: 'The code went to address 0. A return address that was not given is zero.',
  },
  {
    // mov eax, 5; fnstcw [esp]
    file: raw('b805000000 d93c24', 'x86', 32), start: { address: '0x1000' },
    steps: ['mov eax, 0x05'], end: { eax: '0x5' }, reason: 'fnstcw needs cwd, a register that Rizin does not have for this processor.',
  },
  {
    // arm code that calls thumb code with an it block, and returns to an odd address.
    file: raw('04e02de5 010000fa 010080e2 04f09de4 0028 08bf 0720 7047', 'arm', 32), start: { address: '0x1000', registers: named({ lr: '0x2001' }) },
    steps: ['str lr, [sp, -4]!', 'blx 0x1010', 'cmp r0, 0', 'it eq', 'moveq r0, 7', 'bx lr', 'add r0, r0, 1', 'pop {pc}'],
    end: { r0: '0x8', sp: '0x7ffef000' }, reason: 'No code is mapped at 0x2000.',
  },
  {
    file: { name: 'thumb.o', data: fixtures ? fixture('thumb.o') : new Uint8Array() }, start: { address: '0x8000038' },
    steps: ['push {r7, lr}', 'movs r0, 2', 'bl sym.inc', 'adds r0, 1', 'bx lr', 'pop {r7, pc}'],
    end: { r0: '0x3', lr: '0x8000041' }, reason: 'The code went to address 0. A return address that was not given is zero.',
  },
  {
    file: { name: 'a64.o', data: fixtures ? fixture('a64.o') : new Uint8Array() }, start: { address: '0x8000048' },
    steps: ['str lr, [sp, -0x10]!', 'mov w0, 2', 'bl sym.inc', 'add w0, w0, 1', 'ret', 'ldr lr, [sp], 0x10', 'ret'],
    end: { x0: '0x3', x30: '0x0' }, reason: 'The code went to address 0. A return address that was not given is zero.',
  },
  {
    // a taken branch, a likely one that is not taken, and a return, each with an instruction behind it that counts or does not.
    file: raw('24040002 10000003 24840001 24040063 24040062 50800003 24840010 24050007 03e00008 00853021', 'mips', 32, true),
    start: { address: '0x1000', registers: named({ ra: '0x2000' }) },
    steps: ['addiu a0, zero, 2', 'b 0x1014', 'addiu a0, a0, 1', 'beqzl a0, 0x1024', 'addiu a1, zero, 7', 'jr ra', 'addu a2, a0, a1'],
    end: { a0: '0x3', a1: '0x7', a2: '0xa' }, reason: 'No code is mapped at 0x2000.',
  },
  {
    // li r3, 7; stw r3, 4(r1); lwz r4, 4(r1); add r3, r3, r4; mtctr r3; blr
    file: raw('38600007 90610004 80810004 7c632214 7c6903a6 4e800020', 'ppc', 32, true), start: { address: '0x1000', registers: named({ lr: '0x1000' }), steps: 6 },
    steps: ['li r3, 7', 'stw r3, 4(r1)', 'lwz r4, 4(r1)', 'add r3, r3, r4', 'mtctr r3', 'blr'],
    end: { r3: '0xe', r4: '0x7', ctr: '0xe' }, reason: 'The limit of 6 steps is reached.',
  },
  {
    file: raw('3f400500 3f500700 0f12 2e41 824f0002 3041', 'msp430', 16),
    start: { address: '0x1000', registers: named({ sp: '0x400' }), memory: [{ address: '0x200', size: 0x200 }] },
    steps: ['mov #0x0005, r15', 'add #0x0007, r15', 'push r15', 'mov @sp, r14', 'mov r15, &0x0200', 'ret'],
    end: { r15: '0xc', r14: '0xc', sp: '0x400' }, reason: 'No code is mapped at 0xc.',
  },
  {
    file: { name: 'fixture.nes', data: fixtures ? fixture('fixture.nes') : new Uint8Array() },
    start: { address: '0x8000', registers: named({ sp: '0xf0' }), memory: [{ address: '0x0', size: 512 }] },
    steps: ['lda #0x2a', 'rts'], end: { a: '0x2a', sp: '0xf2' }, reason: 'No code is mapped at 0x1.',
  },
];

parity('code runs as on the official machine', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'rzweb-code-'));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  for (const { file, start, steps, end, reason } of samples) {
    const session = await opened(file);
    const asked: string[] = [], answers: string[] = [];
    const found = evaluateInstructions(command => {
      const answer = session['annotationCommand'](command);
      asked.push(command);
      answers.push(answer.trim());
      return answer;
    }, start);
    await session.close();
    expect(found.steps.map(step => step.instruction)).toEqual(steps);
    expect(Object.fromEntries(found.registers.map(({ name, after }) => [name, after]))).toMatchObject(end);
    expect(found.reason).toBe(reason);

    const { target } = file;
    const path = target ? join(folder, file.name) : resolve(fixtures!, file.name);
    if (target) writeFileSync(path, file.data as Uint8Array);
    const official = reference(path, asked, target
      ? ['-a', target.arch, '-b', String(target.bits), '-E', target.bigEndian ? 'big' : 'little', '-m', String(target.base)] : []);
    // the numbers of the open files differ.
    const text = (answer: string, i: number) => asked[i] === 'omlj'
      ? parseNativeJson(answer).map(({ from, to, perm }: { from: number; to: number; perm: string }) => [from, to, perm].join(' ')).sort() : answer;
    asked.forEach((command, i) => expect(text(answers[i], i), `${steps[0]}: ${command}`).toEqual(text(official[i], i)));
  }
});

// code, start values, and what a processor makes of them. the answers were recorded on one.
type Result = [code: string, registers: Record<string, string>, command: string, processor: string];
const wrong: Result[] = [
  ['83c8ff', {}, 'ar rax', '0xffffffff'], // or eax, -1
  ['83d0ff', {}, 'ar rax', '0xffffffff'], // adc eax, -1
  ['83d8ff', {}, 'ar rax', '0x1'], // sbb eax, -1
  ['6aff', {}, 'pv8 @ rsp', '0xffffffffffffffff'], // push -1
  ['6653', {}, 'ar rsp', '0x70ffe'], // push bx
  ['666a05', {}, 'ar rsp', '0x70ffe'], // push word 5
  ['4188c0', { r8: '0x1122334455667788', rax: '1' }, 'ar r8', '0x1122334455667701'], // mov r8b, al
  ['668d03', { rax: '0x11111111', rbx: '0x22222222' }, 'ar rax', '0x11112222'], // lea ax, [rbx]
  ['8d040b', { rbx: '0xffffffff', rcx: '2' }, 'ar rax', '0x1'], // lea eax, [rbx + rcx]
  ['67488d4304', { rbx: '0x100000000' }, 'ar rax', '0x4'], // lea rax, [ebx + 4]
  ['0f44c3', { rax: '0x1100000000' }, 'ar rax', '0x0'], // cmove eax, ebx
  ['d3e0', { cf: '1' }, 'ar cf', '0x1'], // shl eax, cl
  ['c9', { rbp: '0x70800' }, 'ar rbp', '0x1234'], // leave
];
const right: Result[] = [
  ['83c87f', {}, 'ar rax', '0x7f'], // or eax, 0x7f
  ['6a7f', {}, 'pv8 @ rsp', '0x7f'], // push 0x7f
  ['0fa0', {}, 'ar rsp', '0x70ff8'], // push fs
  ['4189c0', { r8: '0x1122334455667788', rax: '1' }, 'ar r8', '0x1'], // mov r8d, eax
  ['8d040b', { rbx: '5', rcx: '2' }, 'ar rax', '0x7'], // lea eax, [rbx + rcx]
  ['0f44c3', { rax: '0x1100000000', rbx: '5', zf: '1' }, 'ar rax', '0x5'], // cmove eax, ebx
  ['f7f1', { rax: '100', rcx: '7' }, 'ar rax', '0xe'], // div ecx
  ['d3e0', { rax: '3', rcx: '33' }, 'ar rax', '0x6'], // shl eax, cl
];
// rizin 0.10 has the numbers of the processor.
const repaired: Result[] = [
  ['f7f1', { rax: '0x10000000', rcx: '7' }, 'ar rax', '0x2492492'], // div ecx
  ['6698', { rax: '0x80' }, 'ar rax', '0xff80'], // cbw
  ['d1d0', { rax: '0x80000000' }, 'ar rax', '0x0'], // rcl eax, 1
  ['d1d8', { rax: '2', cf: '1' }, 'ar rax', '0x80000001'], // rcr eax, 1
  ['48f7f9', { rax: '0xffffffffc46535f9', rdx: '0xffffffffffffffff', rcx: '1000' }, 'ar rax', '0xfffffffffff0bdc0'], // idiv rcx
];
(later ? right : wrong).push(...repaired);
const stops: [code: string, registers: Record<string, string>, reason: string][] = [
  ['f7f1', {}, 'div divides by zero, or its result is too large for the register.'],
  ['f7f1', { rdx: '1', rcx: '1' }, later ? 'div divides by zero, or its result is too large for the register.' : 'Rizin computes a wrong result for div.'],
  ['d9e8', {}, 'Rizin computes wrong results for x87 instructions such as fld1.'],
  ['64488b042528000000', {}, 'Rizin does not know where the segment fs starts.'],
  ['f7d8', {}, 'Rizin does not describe everything that neg does.'],
  ['0f94c0', {}, 'Rizin has no model of setz.'],
  ['488918', {}, 'mov writes 8 bytes at 0x0, where no writable memory is mapped.'],
  ['488918', { rax: '0x1000' }, 'mov writes 8 bytes at 0x1000, where no writable memory is mapped.'],
  ['488918', { rax: '0x70ffc' }, 'mov writes 8 bytes at 0x70ffc, where no writable memory is mapped.'],
  ['488918', { rax: '0xfffffffffffffffc' }, 'mov writes to memory that is not mapped.'],
  ['488b18', { rax: '0x70ffc' }, 'mov reads 8 bytes at 0x70ffc, where no readable memory is mapped.'],
];

withEngine('a run stops where rizin has no right result', async () => {
  const codes = [...wrong, ...right, ...stops].map(([code]) => code.padEnd(32, '90'));
  const session = await opened(raw(codes.join('') + 'ebfeb8'));
  const at = (i: number) => '0x' + (0x1000 + i * 16).toString(16);
  const memory = [{ address: '0x70000', size: 0x1000 }, { address: '0x70800', bytes: '3412000000000000' }];
  const evaluate = (i: number, registers: Record<string, string>, steps = 1) =>
    session.evaluate({ address: at(i), registers: named({ rsp: '0x71000', ...registers }), memory, steps });
  const answer = (command: string) => BigInt(/0x[0-9a-f]+/.exec(session['annotationCommand'](command))![0]);

  wrong.forEach(([code, registers, command, processor], i) => {
    const { steps, next, reason } = evaluate(i, registers);
    expect([steps, next], code).toEqual([[], at(i)]);
    expect(reason, code).toMatch(/^Rizin computes a wrong result for \w+\.$/);
    // once rizin gives the answer of the processor, its rule can go.
    expect(answer(command), code).not.toBe(BigInt(processor));
  });
  right.forEach(([code, registers, command, processor], i) => {
    expect(evaluate(wrong.length + i, registers).reason, code).toBe('The limit of 1 step is reached.');
    expect(answer(command), code).toBe(BigInt(processor));
  });
  stops.forEach(([code, registers, reason], i) => {
    const found = evaluate(wrong.length + right.length + i, registers);
    expect([found.steps, found.reason], code).toEqual([[], reason]);
  });

  // the file ends in the middle of its last instruction.
  const cut = session.evaluate({ address: '0x' + (Number(at(codes.length)) + 2).toString(16) });
  expect([cut.steps, cut.reason]).toEqual([[], `The bytes at ${cut.address} are no instruction.`]);
  const { steps, reason } = evaluate(codes.length, {}, 256);
  expect([steps.length, reason]).toEqual([256, 'The limit of 256 steps is reached.']);
  const parts = session.evaluate({ address: at(codes.length), registers: named({ ah: '0x12', al: '0x34', r9d: '010' }), steps: 1 });
  expect(parts.registers).toEqual([{ name: 'rax', before: '0x1234', after: '0x1234' }, { name: 'r9', before: '0xa', after: '0xa' }]);

  const refused: [Omit<StartState, 'address'>, string][] = [
    [{ steps: 0 }, 'Run 1 to 256 steps.'], [{ steps: 257 }, 'Run 1 to 256 steps.'],
    [{ registers: named({ r99: '1' }) }, 'The machine has no register named r99.'],
    [{ registers: named({ ebx: '0x100000000' }) }, 'ebx holds 32 bits.'], [{ registers: named({ zf: '2' }) }, 'zf holds 1 bit.'],
    [{ registers: named({ rax: 'ff' }) }, 'rax takes a decimal number, or a hexadecimal one with 0x, up to 64 bits.'],
    [{ registers: named({ rip: '0x1000' }) }, 'The address decides where the code starts.'],
    [{ registers: [...named({ rdi: '5' }), ...named({ rdi: '6' })] }, 'rdi has two values.'],
    [{ memory: [{ address: '0x70000', bytes: 'abc' }] }, 'The bytes for 0x70000 are no pairs of hex digits.'],
    [{ memory: [{ address: '0x70000' }] }, 'Give 1 to 65,536 bytes for 0x70000.'],
    [{ memory: [{ address: 'stack', size: 8 }] }, 'stack is no address. Write it in decimal, or in hexadecimal with 0x.'],
    [{ memory: [{ address: '0xfffffffffffffff0', size: 64 }] }, 'The block at 0xfffffffffffffff0 goes beyond the last address.'],
    [{ memory: Array(17).fill({ address: '0x70000', size: 1 }) }, 'Give up to 16 blocks of memory.'],
  ];
  for (const [start, message] of refused) expect(() => session.evaluate({ address: '0x1000', ...start })).toThrow(message);
  await session.close();
  const old = await opened(raw('50', 'x86', 16));
  expect(() => old.evaluate({ address: '0x1000' })).toThrow('Code can be evaluated for x86, arm, mips, ppc, msp430, 6502, not for 16-bit x86.');
});

it('start values are read as they are typed', () => {
  expect(readStart('rdi = 0x70000\n\nrsi=5, rdx = ff', '0x70000 = 68 69 00\n71000=1 byte; 0x72000 = 64 bytes')).toEqual({
    registers: named({ rdi: '0x70000', rsi: '5', rdx: 'ff' }),
    memory: [{ address: '0x70000', bytes: '68 69 00' }, { address: '71000', size: 1 }, { address: '0x72000', size: 64 }],
  });
  expect(readStart(' ', '\n')).toEqual({ registers: [], memory: [] });
  expect(() => readStart('rdi 5', '')).toThrow('Write "rdi 5" as a name, an equals sign and a value.');
  expect(() => readStart('', '0x70000 =')).toThrow('Write "0x70000 =" as a name, an equals sign and a value.');
});
