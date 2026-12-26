import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { listingEngines, reads } from '../../../../mcp/src/decompiler';
import { Archive } from '../../../../mcp/src/containers/archive';
import { finish, whole } from '../../../../mcp/src/containers/container';
import { FileBytes } from '../../../../mcp/src/fileBytes';
import { describeProcessor, factRows, listProcessors, readFacts, resourceText, type TargetFacts } from '../../../../mcp/src/targetFacts';
import type { RawTarget } from '../../../../mcp/src/target';
import { containers, fixture, fixtures, later, parity, reference, runtime, startSession, withEngine } from './engine';

const names = ['a64be.o', 'a64.o', 'answer.class', 'armbe.o', 'arm.o', 'constant.wasm', 'debug-pie', 'elf32', 'fixture.nes', 'high.elf',
  'libexample.so', 'mac.o', 'machintel.o', 'mips.o', 'mipsel.o', 'msp430.o', 'pe32.exe', 'pe64.exe', 'ppc.o', 'ppc64le.o', 'raw.bin',
  'rebased', 'rv.o', 'rv32.o', 'sparc.o', 'stripped', 'thumb.o', 'tiny', 'win32.obj', 'windows.obj', 'zero.elf'];

// the same questions to the release. ihj ends it on mach-o files, so only elf files are asked for it.
function native(file: string, extra: string[], format: string | null, target?: RawTarget) {
  const bytes = FileBytes.of(new Uint8Array(readFileSync(file)));
  const summary = JSON.stringify({ core: { format: format ?? 'any' }, bin: {} });
  const asked: string[] = [];
  readFacts(command => { asked.push(command); return command === 'ij' ? summary : command.endsWith('j') ? '[]' : '0'; }, {}, bytes, target);
  const answers = new Map(reference(file, asked, extra).map((text, i) => [asked[i], text]));
  return readFacts(command => answers.get(command)!, {}, bytes, target);
}

parity('describes every file as the release does', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const found: Record<string, TargetFacts> = {};
  for (const name of names) {
    found[name] = await session.describeTarget({ data: fixture(name) });
    expect.soft({ ...found[name], resources: { ...found[name].resources, decompilers: [] } }, name)
      .toEqual(native(resolve(fixtures!, name), [], found[name].format));
  }
  expect(found.tiny).toMatchObject({
    format: 'elf64', arch: 'x86', bits: 64, bigEndian: false, os: 'linux', base: '0x400000',
    entries: [{ address: '0x401020', type: 'program' }, { type: 'init' }, { type: 'fini' }],
    resources: { conventions: later ? 7 : 5, syscalls: 363, types: 137, prototypes: 526, pseudocode: true, decompilers: listingEngines(JSON.parse(reference(resolve(fixtures!, 'tiny'), ['?*j'])[0])) },
  });
  expect(found.tiny.maps[1]).toEqual({ from: '0x400000', to: '0x4004a8', permissions: 'r--', name: 'fmap.LOAD0' });
  // no recognized format, no base and no entry.
  expect(found['raw.bin']).toMatchObject({ format: null, machine: null, base: null, entries: [], mapCount: 1, look: { order: expect.any(String) } });
  expect(found.tiny.look).toBeUndefined();
  expect(found['windows.obj'].base).toBeNull();
  expect(found['sparc.o'].resources.pseudocode).toBe(false);
  const jsdec = found.tiny.resources.decompilers.includes('pdd');
  expect(resourceText(found['fixture.nes'].resources)).toBe('1 calling convention, no syscalls, 121 types, 500 prototypes, pseudocode, ' + (jsdec ? 'decompiler jsdec' : 'no decompiler'));
  expect(resourceText(found['msp430.o'].resources)).toMatch(/, no decompiler$/);
}, 600_000);

withEngine('names jsdec for the processors that it does not refuse, and for no other', async ({ skip, onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.open({ name: 'raw.bin', data: fixture('raw.bin') }, { deferAnalysis: true, enableCache: false });
  if (!session.capabilities().decompilers.includes('pdd')) skip();
  await session.executeCommand('af+ 0 one;afb+ 0 0 4');
  const wrong: string[] = [];
  let refused = 0;
  for (const { arch } of await session.listProcessors()) {
    // `asm.arch` refuses i4004, because the bits of the one before do not fit it.
    if (arch === 'i4004') continue;
    const { output: said } = await session.executeCommandDetailed(`e asm.arch=${arch};pddj`);
    const no = said.includes(arch + ' is not currently supported');
    refused += Number(no);
    if (no === reads('pdd', arch)) wrong.push(arch + ': ' + said.slice(0, 80));
  }
  expect(wrong).toEqual([]);
  expect(refused).toBeGreaterThan(40);
}, 600_000);

parity('describes a file with a chosen processor or base as the release opens it', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const raw = resolve(fixtures!, 'raw.bin');
  await session.describeTarget({ data: fixture('raw.bin') });
  for (const target of [
    { arch: 'mips', bits: 32, bigEndian: true, base: 0x1000 },
    { arch: 'arm', bits: 16, bigEndian: false, base: '0x8000', cpu: 'cortexm' },
    { arch: 'avr', bits: 8, bigEndian: false, base: 0 },
  ]) {
    // the bytes are those of the question before.
    const ours = await session.describeTarget({ target });
    const args = ['-n', '-a', target.arch, '-b', String(target.bits), '-m', String(target.base), '-E', target.bigEndian ? 'big' : 'little',
      ...(target.cpu ? ['-e', 'asm.cpu=' + target.cpu] : [])];
    expect.soft({ ...ours, resources: { ...ours.resources, decompilers: [] } }, target.arch).toEqual(native(raw, args, null, target));
  }
  await session.describeTarget({ data: fixture('debug-pie') });
  const moved = await session.describeTarget({ loadBase: '0x500000' });
  expect(moved.base).toBe('0x500000');
  expect(moved.entries[0].address).toBe('0x501050');
  expect({ ...moved, resources: { ...moved.resources, decompilers: [] } }).toEqual(native(resolve(fixtures!, 'debug-pie'), ['-B', '0x500000'], moved.format));
});

withEngine('refuses a mapping that does not fit and still answers the next question', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.describeTarget({ data: fixture('raw.bin') });
  const target = { arch: 'mips', bits: 32, bigEndian: true, base: 0 };
  await expect(session.describeTarget({ target: { ...target, arch: 'nonsense' } })).rejects.toThrow('Unsupported raw target');
  await expect(session.describeTarget({ target: { ...target, cpu: 'nonsense' } })).rejects.toThrow('no cpu named nonsense');
  await expect(session.describeTarget({ target: { ...target, regions: [{ offset: 0, address: 0, size: 4096 }] } })).rejects.toThrow('Region 1 ends at file offset 0x1000, but the file ends at 0x100');
  await expect(session.describeTarget({ data: new Uint8Array() })).rejects.toThrow('empty');
  expect((await session.describeTarget({ data: fixture('tiny') })).format).toBe('elf64');
  await expect(session.describeTarget({ loadBase: '0xffffffffffffff00' })).resolves.toBeDefined();
});

withEngine('opens a raw file for every processor that it lists', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  // a form can ask before it has shown the file.
  const listed = await session.listProcessors();
  expect(listed.length).toBeGreaterThan(50);
  await session.describeTarget({ data: fixture('raw.bin') });
  expect(listed.find(row => row.arch === 'null')).toBeUndefined();
  const refused: string[] = [];
  for (const { arch, bits } of listed) {
    const { cpus, bigEndian } = await session.describeProcessor(arch);
    for (const [i, width] of bits.entries()) {
      const target = { arch, bits: width, bigEndian: bigEndian[bigEndian.length - 1 - i % bigEndian.length], base: 0x100, cpu: cpus[cpus.length - 1] };
      const facts = await session.describeTarget({ target }).catch(String);
      if (typeof facts === 'string') refused.push(arch + ' ' + facts);
      else expect.soft(facts).toMatchObject({ arch, bits: width, bigEndian: target.bigEndian, format: 'raw', cpu: target.cpu ?? arch });
    }
  }
  expect(refused).toEqual([]);
});

parity('lists the processors of the release', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  await session.describeTarget({ data: fixture('raw.bin') });
  const listed = await session.listProcessors();
  expect(listed.find(row => row.arch === '6502')).toEqual({ arch: '6502', description: expect.stringContaining('NES'), bits: [8, 16] });
  const file = resolve(fixtures!, 'raw.bin');
  const native = reference(file, ['Laj'])[0];
  expect(listed).toEqual(listProcessors(() => native));
  for (const arch of ['arm', 'm68k', 'x86', 'mips', 'java']) {
    const asked: string[] = [];
    describeProcessor(command => { asked.push(command); return ''; }, arch);
    const answers = new Map(reference(file, asked).map((text, i) => [asked[i], text]));
    const ours = await session.describeProcessor(arch);
    expect(ours).toEqual(describeProcessor(command => answers.get(command)!, arch));
    if (arch === 'arm') expect(ours.cpus).toContain('cortexm');
    expect(ours.bigEndian).toEqual(arch === 'm68k' || arch === 'java' ? [true] : arch === 'x86' ? [false] : [false, true]);
  }
});

it.skipIf(!runtime || !containers)('describes a part of an archive or universal binary', async ({ onTestFinished }) => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const archive = Archive.open(FileBytes.of(new Uint8Array(readFileSync(resolve(containers!, 'universal')))), 'universal')!;
  finish(archive.list());
  const parts = [];
  for (const i of archive.members.keys()) {
    const { arch, bits, format } = await session.describeTarget({ data: whole(archive.content(i).unpack()) });
    parts.push([format, arch, bits]);
  }
  expect(parts).toEqual([['mach064', 'arm', 64], ['mach064', 'x86', 64]]);
});

const facts: TargetFacts = {
  format: 'elf64', machine: 'AMD x86-64 architecture', arch: 'x86', cpu: 'x86', bits: 64, bigEndian: false, os: 'linux', base: '0x400000',
  entries: [{ address: '0x401060', type: 'program' }, { address: '0x401140', type: 'init' }], entryCount: 2,
  maps: [{ from: '0x401000', to: '0x402000', permissions: 'r-x', name: 'LOAD1' }, { from: '0x400000', to: '0x401000', permissions: 'r--', name: 'LOAD0' }], mapCount: 2, damage: null,
  resources: { conventions: 5, syscalls: 363, types: 137, prototypes: 526, pseudocode: true, decompilers: [] },
};

it('puts the facts of a file next to those of the chosen target', () => {
  const chosen: TargetFacts = {
    ...facts, format: 'raw', machine: null, arch: 'arm', cpu: 'cortexm', bits: 16, os: null, base: '0x8000', entries: [], entryCount: 0,
    maps: [{ from: '0x8000', to: '0x9000', permissions: 'r-x', name: '' }], mapCount: 1,
  };
  expect(factRows(facts, chosen)).toEqual([
    ['Format', 'elf64, AMD x86-64 architecture, linux', 'raw'],
    ['Processor', 'x86, 64-bit, little endian', 'arm, cortexm, 16-bit, little endian'],
    ['Base address', '0x400000', '0x8000'],
    ['Entry point', '0x401060', 'None'],
    ['Mapped', '0x400000 to 0x402000 in 2 parts', '0x8000 to 0x9000'],
    ['Resources', '5 calling conventions, 363 syscalls, 137 types, 526 prototypes, pseudocode, no decompiler', undefined],
  ]);
  expect(factRows(facts).map(row => row[2])).toEqual(Array(6).fill(undefined));
  expect(factRows({ ...facts, format: null, machine: null, os: null, base: null, entries: [{ address: '0x10', type: 'init' }] }).slice(0, 4)).toEqual([
    ['Format', 'Not recognized', undefined], ['Processor', 'x86, 64-bit, little endian', undefined],
    ['Base address', 'None', undefined], ['Entry point', '0x10 (init)', undefined],
  ]);
});
