import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { findBase } from '../../../../mcp/src/raw/base';
import { findMarks } from '../../../../mcp/src/raw/marks';
import { startSession, withEngine } from './engine';

// pump.rs, built for five processors.
const firmware = (name: string) => new Uint8Array(readFileSync(`mcp/test/firmware/${name}.bin`));
const zeros = (size: number) => new Uint8Array(size);
const joined = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts));

withEngine('proposes the processor and the base of a file without a header', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const propose = async (data: Uint8Array) => {
    await session.describeTarget({ data });
    return session.proposeTargets();
  };
  for (const [name, target] of [
    ['cortex-m3', { arch: 'arm', bits: 16, bigEndian: false, cpu: 'cortexm', base: '0x8000000', entry: '0x80002b8' }],
    ['mips', { arch: 'mips', bits: 32, bigEndian: true, base: '0xbfc00000' }],
    ['riscv32', { arch: 'riscv', bits: 32, bigEndian: false, base: '0x20400000' }],
    ['riscv64', { arch: 'riscv', bits: 64, bigEndian: false, base: '0x80000000' }],
    ['ppc64', { arch: 'ppc', bits: 64, bigEndian: true, base: '0x10000000' }],
  ] as const) {
    const proposals = await propose(firmware(name));
    expect.soft(proposals[0].target, name).toEqual(target);
    expect.soft(proposals.length, name).toBeLessThan(4);
    expect.soft(proposals.flatMap(({ reasons }) => reasons).join(' '), name).toMatch(/instructions.*, mostly/);
    // it is only said. the file is still open as it was.
    expect.soft(await session.describeTarget({}), name).toMatchObject({ format: null, base: null });
  }
  // the vector table counts even when hardly any code follows it.
  expect((await propose(firmware('cortex-m3').slice(0, 1024)))[0]).toMatchObject({ target: { arch: 'arm', bits: 16, cpu: 'cortexm' }, sure: 'very likely' });

  const noise = zeros(20000);
  for (let i = 0, value = 1; i < noise.length; i++) noise[i] = (value = Math.imul(value, 1103515245) + 12345 >>> 0) >>> 16;
  for (const data of [noise, zeros(5000), new TextEncoder().encode('nothing but words. '.repeat(500)), Uint8Array.of(1, 2, 3)]) {
    expect.soft(await propose(data), String(data.length)).toEqual([]);
  }
}, 120_000);

it('finds the base through the addresses that lead to a text or a function', () => {
  const mips = { bytes: firmware('mips'), arch: 'mips', bits: 32, bigEndian: true };
  expect(findBase(mips)).toMatchObject({ base: 0xbfc00000 });
  // behind something else it begins earlier.
  expect(findBase({ ...mips, bytes: joined(zeros(0x10000), mips.bytes) })).toMatchObject({ base: 0xbfbf0000 });
  expect(findBase({ ...mips, bytes: zeros(5000) })).toBeUndefined();
});

it('knows a file by what has to stand at its beginning or its end', () => {
  const marks = (bytes: Uint8Array) => [...findMarks(FileBytes.of(bytes))].map(({ arch, bits, base, entry }) => ({ arch, bits, base, entry }));
  expect(marks(firmware('cortex-m3'))).toEqual([{ arch: 'arm', bits: 16, base: 0x8000000, entry: 0x80002b8 }]);
  const sector = zeros(512);
  sector.set([0xeb, 0x3c, 0x90]);
  sector.set([0x55, 0xaa], 510);
  expect(marks(sector)).toEqual([{ arch: 'x86', bits: 16, base: 0x7c00, entry: 0x7c00 }]);
  const bios = zeros(65536).fill(0x90);
  bios.set([0xea, 0x5b, 0xe0, 0, 0xf0], 65520);
  expect(marks(bios)).toContainEqual({ arch: 'x86', bits: 16, base: 0xf0000, entry: 0xffff0 });
  expect(marks(firmware('mips'))).toEqual([]);
});
