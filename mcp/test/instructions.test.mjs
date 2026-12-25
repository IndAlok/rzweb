// what an instruction does, and what code does with the values that a client gives it.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { workspace } from './client.mjs';

const skip = !process.env.RZWEB_WASM_DIR;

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
  // the first save adds the name of the project to its settings.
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

  // without the pointer there is no memory to write to.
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
  assert.deepEqual(await refused({ context_id: other }), ['unsupported', 'Code can be evaluated for x86, arm, mips, ppc, msp430, 6502, not for sparc.']);
});
