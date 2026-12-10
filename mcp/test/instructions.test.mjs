import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { workspace } from './client.mjs';
import { needs } from './needs.mjs';

const skip = needs('RZWEB_WASM_DIR');

test('a client reads the effects of an instruction and runs code in a copy', { skip, timeout: 300000 }, async t => {
  const { root, engine, call } = await workspace(t, true, true);
  const open = async (arch, bits, code, base = '0x1000') => {
    const path = join(root, arch);
    await writeFile(path, Buffer.from(code, 'hex'));
    return (await call('context_create', { path, target: { arch, bits, bigEndian: false, base } })).context_id;
  };
  // mov eax, 5; add eax, 7; push rax; mov rbx, [rsp]; mov [rdi], ebx; cpuid
  const context_id = await open('x86', 64, 'b80500000083c00750488b1c24891f0fa2');
  const { effects } = await call('describe_location', { context_id, address: '0x1008', kind: 'instruction' });
  assert.deepEqual(effects, { reads: ['rsp', 'rax'], writes: ['rsp'], conditional: [], memory: ['write'], stack: -8 });

  const state = async () => [await call('context_get', { context_id }), await call('read_bytes', { context_id, address: '0', length: 17, space: 'file' }),
    Buffer.from(engine.saveRzdb()).toString(), engine.cmd('s'), engine.cmd('omlj'), engine.cmd('ar')];
  engine.saveRzdb();
  const before = await state();
  const input = { context_id, address: '1000', registers: [{ name: 'rdi', value: '70000' }], memory: [{ address: '0x70000', bytes: 'ff ff ff ff ff ff ff ff' }] };
  const found = await call('evaluate_instructions', input);
  assert.deepEqual(found.steps.map(({ address, changes, memory }) => [address, changes, memory]), [
    ['0x1000', { rax: '0x5' }, []],
    ['0x1005', { rax: '0xc', pf: '0x1' }, []],
    ['0x1008', { rsp: '0x7ffeeff8' }, [{ kind: 'write', address: '0x7ffeeff8', bytes: 8, value: '0xc' }]],
    ['0x1009', { rbx: '0xc' }, [{ kind: 'read', address: '0x7ffeeff8', bytes: 8, value: '0xc' }]],
    ['0x100d', {}, [{ kind: 'write', address: '0x70000', bytes: 4, value: '0xc' }]],
  ]);
  assert.deepEqual([found.next, found.reason, found.assumed, found.stack], ['0x100f', 'Rizin has no model of cpuid.', [], { address: '0x7ffe0000', bytes: 65536 }]);
  assert.deepEqual(found.registers.find(row => row.name === 'rdi'), { name: 'rdi', before: '0x70000', after: '0x70000' });
  assert.deepEqual(await call('evaluate_instructions', input), found);
  assert.deepEqual(await state(), before);

  const { next, reason, assumed } = await call('evaluate_instructions', { context_id, address: '1000' });
  assert.deepEqual([next, reason, assumed], ['0x100d', 'mov writes 4 bytes at 0x0, where no writable memory is mapped.', ['rdi']]);
  await call('command', { context_id, command: 'wx b806000000 @ 0x1000' });
  assert.equal((await call('evaluate_instructions', { ...input, steps: 2 })).steps[1].changes.rax, '0xd');

  const refused = async args => {
    const { code, message } = await call('evaluate_instructions', { address: '1000', ...args }, true);
    return [code, message];
  };
  assert.deepEqual(await refused({ context_id, registers: [{ name: 'r99', value: '1' }] }), ['invalid-argument', 'The machine has no register named r99.']);
  const other = await open('sparc', 32, '01000000');
  assert.deepEqual(await refused({ context_id: other }), ['unsupported', 'Code can be evaluated for x86, arm, mips, ppc, riscv, msp430, 6502, not for sparc.']);
});

test('code that cannot go on says why, before a wrong value appears', { skip, timeout: 300000 }, async t => {
  const { root, call } = await workspace(t);
  const cases = [
    ['x86-64', 'f7f9', {}, 'idiv divides by zero, or its result is too large for the register.'],
    ['x86-64', '64488b042528000000', {}, 'mov works with a segment register, and only the operating system knows where its segment starts.'],
    ['x86-64', 'dec1', { cwd: '0x27f' }, 'faddp has no result, because the control word asks for a shorter precision than the one that is calculated.'],
    ['x86-32', '0f05', {}, 'syscall calls the operating system, which decides what changes.'],
    ['x86-32', 'e460', {}, 'in reads or writes a port, and no device is connected to it.'],
    ['x86-32', 'c518', { eax: '0x1000' }, 'lds works with a segment register, and only the operating system knows where its segment starts.'],
    ['mips-32-be', '00851020', { a0: '0x7fffffff', a1: '1' }, 'add raises an exception, because the result is too large for its register.'],
    ['mips-32-be', '0085001a', { a0: '1' }, 'div has no defined result for these values.'],
    ['mips-32-be', '0000000d', {}, 'break raises an exception.'],
    ['arm', '021a31ee', { fpscr: '0x400000' }, 'vadd.f32 has no result, because the control register for floating point numbers asks for another rounding, or another treatment of very small numbers, than the one that is calculated.'],
    ['ppc-32-be', '7c6323d6', { r3: '1' }, 'divw has no defined result for these values.'],
    ['ppc-32-be', '7fe00008', {}, 'trap raises an exception.'],
    ['6502', '02', {}, 'Rizin has no model of hlt.'],
  ];
  for (const [kind, code, registers, wanted] of cases) {
    const [arch, bits] = kind.split('-');
    const path = join(root, kind + code);
    await writeFile(path, Buffer.from(code, 'hex'));
    const { context_id } = await call('context_create', { path, target: { arch, bits: Number(bits ?? { arm: 32, 6502: 8 }[arch]), bigEndian: kind.endsWith('be'), base: '0x1000' } });
    const { steps, next, reason, compared } = await call('evaluate_instructions', { context_id, address: '0x1000', registers: Object.entries(registers).map(([name, value]) => ({ name, value })) });
    assert.deepEqual([kind, steps, next, reason], [kind, [], '0x1000', wanted]);
    assert.ok(compared.includes(` forms of ${kind} instructions `), compared);
  }
});

test('an invalid number sets a flag and the code goes on', { skip, timeout: 300000 }, async t => {
  const { root, call } = await workspace(t);
  const path = join(root, 'riscv');
  // fsub.d fs0, fs9, fa4; addi a0, a0, 1
  await writeFile(path, Buffer.from('53f4ec0a13051500', 'hex'));
  const { context_id } = await call('context_create', { path, target: { arch: 'riscv', bits: 64, bigEndian: false, cpu: 'sifive-u74', base: '0x1000' } });
  const endless = '0x7ff0000000000000';
  const { steps, next } = await call('evaluate_instructions', { context_id, address: '0x1000', steps: 2, registers: [{ name: 'fa4', value: endless }, { name: 'fs9', value: endless }] });
  assert.deepEqual([steps.map(({ changes }) => changes), next], [[{ fs0: '0x7ff8000000000000', fcsr: '0x10' }, { a0: '0x1' }], '0x1008']);
});
