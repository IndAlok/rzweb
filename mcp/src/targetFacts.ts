import { OutputTooLarge } from './command.js';
import { lookAt, type Look } from './containers/look.js';
import { decompilerNames, listingEngines, reads, type DecompilerChoice } from './decompiler.js';
import type { ByteSource } from './fileBytes.js';
import { address64, compareAddresses, mappingOf } from './location.js';
import { list, parseNativeJson } from './nativeJson.js';
import { likely } from './options.js';
import type { RawTarget } from './target.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface Resources {
  conventions: number;
  syscalls: number;
  types: number;
  prototypes: number;
  pseudocode: boolean;
  decompilers: string[];
}

export interface TargetFacts {
  // 'raw' for a raw mapping, null for unrecognized bytes.
  format: string | null;
  machine: string | null;
  arch: string;
  cpu: string;
  bits: number;
  bigEndian: boolean;
  os: string | null;
  base: string | null;
  entries: { address: string; type: string }[];
  maps: { from: string; to: string; permissions: string; name: string }[];
  // can be more than the lists above hold.
  entryCount: number;
  mapCount: number;
  damage: string | null;
  missing?: string;
  look?: Look;
  resources: Resources;
}

const listed = 32;

interface Summary {
  core?: { format?: string; packet?: string; size?: number };
  bin?: { bintype?: string; machine?: string; baddr?: unknown };
}

// null for more parts than the output limit allows.
function readParts(run: Run) {
  try {
    return ['iSj', 'iSSj'].flatMap(command => list(run, command) as { name: string; paddr: unknown; size: unknown }[]);
  } catch (error) {
    if (error instanceof OutputTooLarge) return null;
    throw error;
  }
}

// their tables give memory sizes, other files' bytes or one byte too many.
const looseSizes = new Set(['art', 'bflt', 'mdmp', 'menuet', 'p9', 'smd', 'symbols']);
const nowhere = '0xffffffffffffffff';

const unloaded = 'Rizin recognizes this file but could not load it, so only its bytes are open. It is damaged, or of a kind that Rizin does not support. '
  + 'Open a complete copy, or choose a processor to read the bytes as code.';

export function readDamage(run: Run): string | null {
  const { core, bin } = parseNativeJson(run('ij')) as Summary;
  // plain bytes have the format any.
  if (!bin && !core?.format) return unloaded;
  const parts = bin && !looseSizes.has(core?.format ?? '') && readParts(run);
  if (!parts) return null;
  // rizin lists no sections when the section table is cut off, at the end of most elf files.
  const elf = core?.format?.startsWith('elf');
  if (elf) {
    const header = new Map((list(run, 'ihj') as { name: string; comment: string }[]).map(({ name, comment }) => [name, comment]));
    parts.push({ name: 'section headers', paddr: header.get('ShOff'), size: Number(header.get('ShentSize')) * Number(header.get('ShNum')) });
  }
  const names = new Set(parts.filter(({ paddr, size }) => {
    const [start, length] = [address64(paddr), address64(size)];
    // other formats' rows say so when a part is only in memory.
    return start && length && (elf || start !== nowhere) && BigInt(length) && BigInt(start) + BigInt(length) > BigInt(core?.size ?? 0);
  }).map(({ name }) => name || 'a part without a name'));
  if (!names.size) return null;
  const more = names.size > 3 ? ` and ${names.size - 3} more` : '';
  return `This file was cut short or its headers are damaged. Missing or incomplete: ${[...names].slice(0, 3).join(', ')}${more}.`;
}

export function readFacts(run: Run, commands: Record<string, unknown>, bytes: ByteSource, target?: RawTarget): TargetFacts {
  const { core, bin } = parseNativeJson(run('ij')) as Summary;
  const setting = (name: string) => run('e ' + name).trim();
  const count = (command: string) => Number(run(command + '~?'));
  const rows = bin && !target ? list(run, 'iej') as { vaddr: unknown; type: string }[] : [];
  const entries = rows.flatMap(({ vaddr, type }) => {
    const address = address64(vaddr);
    return address ? [{ address, type }] : [];
  });
  const maps = (list(run, 'omlj') as Record<string, unknown>[]).flatMap(row => {
    const map = mappingOf(row);
    return map ? [{ from: map.from, to: map.to, permissions: map.perm, name: map.name }] : [];
  });
  const base = target ? address64(target.base) : bin?.bintype ? address64(bin.baddr) : null;
  const os = setting('asm.os');
  const arch = setting('asm.arch');
  // rizin unpacks some files itself, and the part it opens can be plain code.
  const format = target ? 'raw' : core?.format && core.format !== 'any' ? core.format : core?.packet?.replace('xtr.', '') ?? null;
  return {
    format, look: format ? undefined : lookAt(bytes),
    machine: (!target && bin?.machine) || null,
    arch, cpu: setting('asm.cpu'), bits: Number(setting('asm.bits')), bigEndian: setting('cfg.bigendian') === 'true',
    os: os && os !== 'none' ? os : null,
    // object files give all ones for no base.
    base: base === nowhere ? null : base,
    entries: entries.slice(0, listed), entryCount: entries.length,
    maps: maps.slice(0, listed), mapCount: maps.length,
    damage: target ? null : readDamage(run),
    missing: onlyDecoder(run),
    resources: {
      conventions: count('afcl'), syscalls: count('asl'), types: count('tl'), prototypes: count('tf'),
      // the setting keeps its old value for a processor without its own syntax.
      pseudocode: setting('asm.parser') === arch + '.pseudo',
      decompilers: listingEngines(commands).filter(engine => reads(engine, arch)),
    },
  };
}

export interface Processor {
  arch: string;
  description: string;
  bits: number[];
}

// `Laj` prints object members between square brackets.
export const processorPlugins = (run: Run) =>
  parseNativeJson('{' + run('Laj').trim().slice(1, -1) + '}') as Record<string, { bits: string; description: string; features: string }>;

export function onlyDecoder(run: Run) {
  const arch = run('e asm.arch').trim();
  const known = processorPlugins(run)[arch];
  return known && !known.features.includes('A') ? `${arch} has only a decoder: there are no functions, references, types or evaluation for it.` : undefined;
}

const subjectOf = (description: string) => description.replace(/^Disassembler for the |(?: \S+-based)? (?:disassembler|disassembly plugin)$/, '');

export function listProcessors(run: Run): Processor[] {
  return Object.entries(processorPlugins(run)).filter(([arch, { features }]) => arch !== 'null' && features.includes('d'))
    .map(([arch, { bits, description }]) => ({ arch, description: subjectOf(description), bits: bits.trim().split(' ').map(Number) }));
}

const orders: Record<Look['order'], string> = {
  empty: 'It is almost empty', regular: 'It repeats itself, like text or tables', mixed: 'It is as varied as code or data', packed: 'It looks packed or encrypted',
};

export const lookText = ({ kind, entropy, order }: Look) =>
  `${kind ? `Its first bytes are those of: ${kind}. ` : ''}${orders[order]}, with ${entropy} of 8 bits a byte.`;

export const listFormats = (run: Run) => (list(run, 'Lij') as { name: string; description: string }[]).filter(({ name }) => name !== 'any')
  .map(({ name, description, ...more }) => ({ name, description: subjectOf(description), ...more }));

export interface ProcessorOptions {
  cpus: string[];
  bits: number;
  bigEndian: boolean[];
}

export const cpusOf = (run: Run, arch: string) => run('Lac ' + arch).split('\n').map(name => name.trim()).filter(Boolean);

// rizin 0.9 is silent when it refuses a value, 0.10 fails. only the first problem is named.
const refusedValue = /cannot (?:set|change|derive)/;

// leaves the session on this processor.
export function describeProcessor(run: Run, arch: string): ProcessorOptions {
  const ask = (settings: string) => {
    try {
      return run(`e asm.arch=${arch};${settings}`).trim();
    } catch (error) {
      if (refusedValue.test(String(error))) return '';
      throw error;
    }
  };
  const cpus = cpusOf(run, arch);
  const widths = listProcessors(run).find(row => row.arch === arch)?.bits ?? [];
  const bits = Number(ask('e asm.bits'));
  const orders = [false, true].filter(big => ask(`e cfg.bigendian=${big};e cfg.bigendian`) === String(big));
  // rizin takes i4004 only with its width, else it answers for the previous processor.
  return { cpus, bits: widths.includes(bits) || !widths.length ? bits : widths[0], bigEndian: orders.length ? orders : [false] };
}

const eachOf = (values: (string | number)[]) => values.length > 1 ? values.slice(0, -1).join(', ') + ' or ' + values[values.length - 1] : String(values[0]);
const oneOrder = ({ arch, bigEndian }: Omit<RawTarget, 'base'>) =>
  new ToolError('invalid-argument', `${arch} is always ${bigEndian ? 'little' : 'big'} endian. Set bigEndian to ${!bigEndian}.`);

export function targetRefusal(run: Run, target: Omit<RawTarget, 'base'>): ToolError | undefined {
  const { arch, bits } = target;
  const known = listProcessors(run).sort((a, b) => a.arch.localeCompare(b.arch));
  const processor = known.find(row => row.arch === arch);
  if (!processor) {
    const names = known.map(row => row.arch), meant = likely(arch.toLowerCase(), names);
    return new ToolError('invalid-argument', `Rizin has no processor named ${arch}. ${meant ? `Did you mean ${meant}? ` : ''}arch takes ${eachOf(names)}.`);
  }
  if (!processor.bits.includes(bits)) return new ToolError('invalid-argument', `${arch} does not work with ${bits} bits. Set bits to ${eachOf(processor.bits)}.`);
  return describeProcessor(run, arch).bigEndian.includes(target.bigEndian) ? undefined : oneOrder(target);
}

// start options use the processor's own byte order if it rejects the chosen one.
export function checkByteOrder(run: Run, target: Omit<RawTarget, 'base'>) {
  const order = () => run('e cfg.bigendian').trim();
  const opened = order(), chosen = String(target.bigEndian);
  if (opened === chosen) return;
  try {
    run('e cfg.bigendian=' + chosen);
  } catch (error) {
    if (!refusedValue.test(String(error))) throw error;
  }
  const possible = order() === chosen;
  run('e cfg.bigendian=' + opened);
  if (!possible) throw oneOrder(target);
}

const amount = (count: number, one: string, many = one + 's') => (count ? count.toLocaleString('en') : 'no') + ' ' + (count === 1 ? one : many);

export function resourceText({ conventions, syscalls, types, prototypes, pseudocode, decompilers }: Resources) {
  const text = [
    amount(conventions, 'calling convention'), amount(syscalls, 'syscall'), amount(types, 'type'), amount(prototypes, 'prototype'),
    pseudocode ? 'pseudocode' : 'no pseudocode', decompilers.length ? 'decompiler ' + decompilers.map(name => decompilerNames[name as DecompilerChoice] ?? name).join(', ') : 'no decompiler',
  ].join(', ');
  return text[0].toUpperCase() + text.slice(1);
}

function mapped({ maps, mapCount }: TargetFacts) {
  if (!maps.length) return 'Nothing';
  const [first] = [...maps].sort((a, b) => compareAddresses(a.from, b.from));
  const [last] = [...maps].sort((a, b) => compareAddresses(b.to, a.to));
  return `${first.from} to ${last.to}` + (mapCount > 1 ? ` in ${mapCount.toLocaleString('en')} parts` : '');
}

function describe(facts: TargetFacts): string[] {
  const { format, machine, arch, cpu, bits, bigEndian, os, base, entries, damage, resources } = facts;
  const entry = entries.find(row => row.type === 'program') ?? entries[0];
  return [
    [format, machine, os].filter(Boolean).join(', ') || (damage ? 'Could not be loaded' : 'Not recognized'),
    [arch, cpu !== arch && cpu, bits + '-bit', bigEndian ? 'big endian' : 'little endian'].filter(Boolean).join(', '),
    base ?? 'None',
    entry ? entry.address + (entry.type === 'program' ? '' : ` (${entry.type})`) : 'None',
    mapped(facts),
    resourceText(resources),
  ];
}

export const factLabels = ['Format', 'Processor', 'Base address', 'Entry point', 'Mapped', 'Resources'];

export function factRows(detected: TargetFacts, chosen?: TargetFacts): [string, string, string | undefined][] {
  const found = describe(detected);
  const wanted = chosen && describe(chosen);
  return factLabels.map((label, i) => [label, found[i], wanted?.[i] === found[i] ? undefined : wanted?.[i]]);
}
