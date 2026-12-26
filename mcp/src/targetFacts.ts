import { OutputTooLarge } from './command.js';
import { lookAt, type Look } from './containers/look.js';
import { decompilerNames, listingEngines, reads, type DecompilerChoice } from './decompiler.js';
import type { ByteSource } from './fileBytes.js';
import { address64, compareAddresses, mappingOf } from './location.js';
import { list, parseNativeJson } from './nativeJson.js';
import type { RawTarget } from './target.js';

type Run = (command: string) => string;

export interface Resources {
  conventions: number;
  syscalls: number;
  types: number;
  prototypes: number;
  pseudocode: boolean;
  decompilers: string[];
}

// what the engine makes of a file before anything is analyzed.
export interface TargetFacts {
  // 'raw' for a raw mapping, null for bytes that rizin does not recognize.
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
  // these can be more than the lists above hold.
  entryCount: number;
  mapCount: number;
  // what is missing in a file that was cut short.
  damage: string | null;
  // only of bytes that rizin does not recognize.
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

// their tables count sizes in memory, bytes of another file or one byte too many.
const looseSizes = new Set(['art', 'bflt', 'mdmp', 'menuet', 'p9', 'smd', 'symbols']);
const nowhere = '0xffffffffffffffff';

// what the headers place behind the last byte. a complete file has nothing there.
export function readDamage(run: Run): string | null {
  const { core, bin } = parseNativeJson(run('ij')) as Summary;
  const parts = bin && !looseSizes.has(core?.format ?? '') && readParts(run);
  if (!parts) return null;
  // rizin lists no sections when the table of them is cut, which is at the end of most elf files.
  const elf = core?.format?.startsWith('elf');
  if (elf) {
    const header = new Map((list(run, 'ihj') as { name: string; comment: string }[]).map(({ name, comment }) => [name, comment]));
    parts.push({ name: 'section headers', paddr: header.get('ShOff'), size: Number(header.get('ShentSize')) * Number(header.get('ShNum')) });
  }
  const names = new Set(parts.filter(({ paddr, size }) => {
    const [start, length] = [address64(paddr), address64(size)];
    // the rows of other formats say so when a part is only in memory.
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
  // rizin takes some files apart itself, and the part that it opens can be plain code.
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
    resources: {
      conventions: count('afcl'), syscalls: count('asl'), types: count('tl'), prototypes: count('tf'),
      // the setting keeps its value for a processor that has no syntax of its own.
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

// Laj prints the members of an object between square brackets.
export const processorPlugins = (run: Run) =>
  parseNativeJson('{' + run('Laj').trim().slice(1, -1) + '}') as Record<string, { bits: string; description: string; features: string }>;

// the names say how a decoder is made as well.
const subjectOf = (description: string) => description.replace(/^Disassembler for the |(?: \S+-based)? (?:disassembler|disassembly plugin)$/, '');

export function listProcessors(run: Run): Processor[] {
  return Object.entries(processorPlugins(run)).filter(([arch, { features }]) => arch !== 'null' && features.includes('d'))
    .map(([arch, { bits, description }]) => ({ arch, description: subjectOf(description), bits: bits.trim().split(' ').map(Number) }));
}

const orders: Record<Look['order'], string> = {
  empty: 'It is almost empty', regular: 'It repeats itself, like text or tables', mixed: 'It is as varied as code or data', packed: 'It looks packed or encrypted',
};

// the look at an unknown file, for people.
export const lookText = ({ kind, entropy, order }: Look) =>
  `${kind ? `Its first bytes are those of: ${kind}. ` : ''}${orders[order]}, with ${entropy} of 8 bits a byte.`;

export const listFormats = (run: Run) => (list(run, 'Lij') as { name: string; description: string }[]).filter(({ name }) => name !== 'any')
  .map(({ name, description, ...more }) => ({ name, description: subjectOf(description), ...more }));

export interface ProcessorOptions {
  cpus: string[];
  // what rizin takes when nobody chooses.
  bits: number;
  // the byte orders it can read.
  bigEndian: boolean[];
}

// leaves the session that answers with this processor.
export function describeProcessor(run: Run, arch: string): ProcessorOptions {
  const ask = (settings: string) => {
    try {
      return run(`e asm.arch=${arch};${settings}`).trim();
    } catch (error) {
      // rizin 0.9 says nothing when it refuses a value, 0.10 fails. an error names only the first problem, and wasm has no calling convention either.
      if (/cannot (?:set|change|derive)/.test(String(error))) return '';
      throw error;
    }
  };
  const cpus = run('Lac ' + arch).split('\n').map(name => name.trim()).filter(Boolean);
  const widths = listProcessors(run).find(row => row.arch === arch)?.bits ?? [];
  const bits = Number(ask('e asm.bits'));
  const orders = [false, true].filter(big => ask(`e cfg.bigendian=${big};e cfg.bigendian`) === String(big));
  // rizin takes i4004 only together with its width, and answers for the processor before it.
  return { cpus, bits: widths.includes(bits) || !widths.length ? bits : widths[0], bigEndian: orders.length ? orders : [false] };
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
  const { format, machine, arch, cpu, bits, bigEndian, os, base, entries, resources } = facts;
  const entry = entries.find(row => row.type === 'program') ?? entries[0];
  return [
    [format, machine, os].filter(Boolean).join(', ') || 'Not recognized',
    [arch, cpu !== arch && cpu, bits + '-bit', bigEndian ? 'big endian' : 'little endian'].filter(Boolean).join(', '),
    base ?? 'None',
    entry ? entry.address + (entry.type === 'program' ? '' : ` (${entry.type})`) : 'None',
    mapped(facts),
    resourceText(resources),
  ];
}

export const factLabels = ['Format', 'Processor', 'Base address', 'Entry point', 'Mapped', 'Resources'];

// what the file says, and what differs when it is opened in the chosen way.
export function factRows(detected: TargetFacts, chosen?: TargetFacts): [string, string, string | undefined][] {
  const found = describe(detected);
  const wanted = chosen && describe(chosen);
  return factLabels.map((label, i) => [label, found[i], wanted?.[i] === found[i] ? undefined : wanted?.[i]]);
}
