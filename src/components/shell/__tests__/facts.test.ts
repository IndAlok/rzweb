import { expect, it } from 'vitest';
import { bitsOf, effectWords, formsOf, operandValues, pointsInto, signedHex } from '../facts';

const draw = (bytes: string, mask: string) => bitsOf(bytes, mask).map(byte => byte.map(({ on, fixed }) => fixed ? on ? 'I' : 'O' : on ? 'i' : 'o').join('')).join(' ');

it('splits an instruction into fixed bits and bits of its operands', () => {
  expect(draw('b810', 'ff00')).toBe('IOIIIOOO oooioooo');
  expect(draw('0f05', 'ff')).toBe('OOOOIIII OOOOOIOI');
  expect([bitsOf('', ''), bitsOf('abc', 'fff'), bitsOf('zz', 'ff')]).toEqual([[], [], []]);
});

it('finds the numbers of an instruction once', () => {
  const values = (record: Record<string, unknown>) => operandValues(record).map(({ value }) => value);
  expect(values({ jump: 0x1234, val: 8, opex: { operands: [{ type: 'imm', value: 8 }, { type: 'mem', disp: -16 }, { type: 'reg', value: 'eax' }] } })).toEqual([0x1234n, 8n, -16n]);
  expect(values({ ptr: '18446744073709551615' })).toEqual([18446744073709551615n]);
  expect(values({ val: 0, jump: 1.5, ptr: 'rax' })).toEqual([]);
});

it('tells what is added to a register from an address', () => {
  const added = (operand: object, ptr?: number) => operandValues({ ptr, opex: { operands: [{ type: 'mem', ...operand }] } }).map(({ displacement }) => displacement);
  expect(added({ base: 'rip', disp: 0x1bf32 }, 0x1f098)).toEqual([false, true]);
  expect([added({ base: 'rbp', disp: -20 }), added({ index: 'rax', disp: 0x4040 }), added({ disp: 0x4040 })]).toEqual([[true], [true], [false]]);
  expect([signedHex(-20n), signedHex(0x1bf32n)]).toEqual(['-0x14', '0x1bf32']);
});

it('says what an instruction does in words', () => {
  const nothing = { reads: [], writes: [], conditional: [], memory: [], stack: 0 };
  expect(effectWords({ ...nothing, reads: ['rsp', 'rbp'], writes: ['rsp'], memory: ['write'], stack: -8 }))
    .toEqual({ reads: 'rsp, rbp', changes: 'rsp', memory: 'written', stack: '-8 bytes' });
  expect(effectWords({ ...nothing, writes: ['rax', 'zf'], conditional: ['rax'] }).changes).toBe('rax (under a condition), zf');
  expect([0, 1, null].map(stack => effectWords({ ...nothing, stack }).stack)).toEqual(['unchanged', '+1 byte', 'depends on a value']);
  expect(effectWords({ ...nothing, stack: null, missing: 'Rizin has no model of it.' }).stack).toBe('unknown');
});

it('writes a number in every way it can be meant', () => {
  expect(formsOf(0x41n, 64)).toEqual({ hex: '0x41', decimal: '65', text: 'A' });
  expect(formsOf(-16n, 64)).toEqual({ hex: '0xfffffffffffffff0', decimal: '18446744073709551600', signed: '-16' });
  expect(formsOf(0xfffffff0n, 64)).toEqual({ hex: '0xfffffff0', decimal: '4294967280', signed: '-16' });
  expect(formsOf(0x68656c6cn, 32).text).toBe('hell');
  expect(formsOf(0x4100n, 32).text).toBeUndefined();
});

it('knows an address of the file from another number', () => {
  const sections = [{ vaddr: 0x1000, vsize: 0x100, size: 0x80 }, { vaddr: 0, size: 0x5000 }, { vaddr: '18446744073709486080', size: 16 },
    { vaddr: null, covered: '0x5000', vsize: 0xc0, size: 0xc0 }];
  expect(pointsInto(0x10ffn, sections)).toBe(0x10ff);
  expect([pointsInto(0x1100n, sections), pointsInto(8n, sections)]).toEqual([null, null]);
  expect(pointsInto(18446744073709486081n, sections)).toBe('18446744073709486081');
  expect(pointsInto(0x50a0n, sections)).toBe(0x50a0);
});
