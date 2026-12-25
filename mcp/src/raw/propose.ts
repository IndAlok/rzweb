import type { ByteSource } from '../fileBytes.js';
import { lookAt } from '../containers/look.js';
import { findBase } from './base.js';
import { cost, isInstruction, WINDOW } from './cost.js';
import { decoders, type Decoder } from './decoders.js';
import { findMarks, type Mark } from './marks.js';

export interface Proposal {
  target: {
    arch: string;
    bits: number;
    bigEndian: boolean;
    cpu?: string;
    // absent when nothing in the file tells it.
    base?: string;
    entry?: string;
  };
  sure: 'very likely' | 'likely' | 'possible';
  reasons: string[];
}

// how many places of the file are read.
const WINDOWS = 8;
// how much of the file is searched for its base.
const SEARCHED = 4 << 20;

// neighbours are alike in sounds and pictures, whether a value takes one byte or four. in a program they know nothing of each other.
function isSmooth(bytes: Uint8Array) {
  for (let step = 1; step < 5; step++) {
    for (let first = 0; first < step; first++) {
      const values = new Set<number>();
      let [count, sum, squares, jumps] = [0, 0, 0, 0];
      for (let i = first; i < bytes.length; i += step) {
        const value = bytes[i];
        if (count++) jumps += (value - bytes[i - step]) ** 2;
        sum += value;
        squares += value * value;
        values.add(value);
      }
      // by chance the jumps would be twice the variance.
      if (values.size > count / 3 && jumps / count < 0.3 * (squares / count - (sum / count) ** 2)) return true;
    }
  }
  return false;
}

// places that look like code, spread over the file, and whether many others are sounds or pictures.
function placesOf(source: ByteSource): [number[], boolean] {
  const { size } = source;
  const step = Math.max(WINDOW, Math.ceil(size / WINDOW / 4096) * WINDOW);
  const bytes = new Uint8Array(WINDOW);
  const counts = new Uint16Array(256);
  const good: number[] = [];
  let smooth = 0;
  for (let at = 0; at + WINDOW <= size; at += step) {
    source.read(at, bytes);
    counts.fill(0);
    for (const byte of bytes) counts[byte]++;
    let entropy = 0;
    let text = counts[9] + counts[10] + counts[13];
    counts.forEach((count, byte) => {
      if (count) entropy -= count / WINDOW * Math.log2(count / WINDOW);
      if (byte > 31 && byte < 127) text += count;
    });
    if (entropy > 3.4 && entropy < 7.45 && counts[0] < WINDOW * 0.6 && counts[255] < WINDOW * 0.4 && text < WINDOW * 0.8) {
      if (isSmooth(bytes)) smooth++;
      else good.push(at);
    }
  }
  const found = Array.from({ length: WINDOWS }, (_, i) => good[Math.floor(good.length * (i + 0.5) / WINDOWS)]);
  return [[...new Set(found)].filter((at) => at !== undefined), smooth > good.length / 4];
}

// what most files without a header are for. it decides between two that read equally well.
const common: Record<string, number> = { arm: 1, mips: 0.5, x86: 0.5, avr: 0.5, riscv: 0.5, xtensa: 1, ppc: 0.5 };

const picWords: Record<string, number> = { baseline: 0x0fff, midrange: 0x3fff };

const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

interface Reading {
  decoder: Decoder;
  windows: string[];
  // how much better it reads than bytes that this decoder is not for, in spreads of those.
  score: number;
}

// what every decoder makes of the same places.
function* read(code: Uint8Array, places: number[], run: (command: string) => string, marked: boolean): Generator<undefined, Reading[], void> {
  const words = new Uint16Array(code.buffer);
  const pairs = places.map((_, i) => Array.from(code.subarray(i * WINDOW, (i + 1) * WINDOW), (byte) => byte.toString(16).padStart(2, '0')).join(''));
  const found: { decoder: Decoder; windows: string[]; off: number }[] = [];
  for (const decoder of decoders) {
    const { arch, bits, bigEndian, cpu, mean } = decoder;
    // the words of a small pic have fewer bits than there is room for, and its decoder ignores the rest.
    const most = cpu && picWords[cpu];
    if (most && words.filter((word) => word > most).length > words.length * 0.05) continue;
    // another processor has its own cpu again. hexagon draws its packets in front of the instructions.
    const windows = run(`e asm.arch=${arch};${cpu ? `e asm.cpu=${cpu};` : ''}e asm.bits=${bits};e cfg.bigendian=${bigEndian};`
      + places.map((place, i) => `pix ${pairs[i]} @ ${place}`).join(';echo ===;')).replace(/^[/|\\[] +/gm, '').split('===\n').map((part) => part.trim());
    found.push({ decoder, windows, off: cost(windows, places) - mean });
    yield;
  }
  // some files are easier to write down than others, whatever reads them. the easiest ones are tables and lists.
  const usual = middle(found.map(({ off }) => off));
  if (usual < -0.75 && !marked) return [];
  return found.map(({ decoder, windows, off }) => ({ decoder, windows, score: (usual - off) / decoder.spread + (common[decoder.arch] ?? 0) }));
}

const hex = (value: number) => '0x' + (value < 0 ? 2n ** 64n + BigInt(value) : BigInt(value)).toString(16);
// the decoders for 64 bits read the code of the narrower processor as well. what the wider one does all the time are loads, stores
// and additions of 64 bits, told by their bits: a mask and what is left of a word.
const wide: Record<string, [mask: number, value: number][]> = {
  mips: [[0xfc000000, 0xdc000000], [0xfc000000, 0xfc000000], [0xfc000000, 0x64000000]],
  ppc: [[0xfc000003, 0xe8000000], [0xfc000003, 0xf8000000], [0xfc000003, 0xf8000001]],
  sparc: [[0xc1f80000, 0xc0580000], [0xc1f80000, 0xc0700000]],
  loongarch: [[0xffc00000, 0x28c00000], [0xffc00000, 0x29c00000], [0xffc00000, 0x02c00000]],
  riscv: [[0x707f, 0x3003], [0x707f, 0x3023], [0xe003, 0x6002], [0xe003, 0xe002]],
};

function bitsOf({ arch, bits, bigEndian, cpu }: Decoder, code: DataView) {
  const patterns = wide[arch];
  if (!patterns || cpu) return bits;
  // an instruction of riscv can begin at every second byte. its first half says enough, and a second one can look the same.
  const size = arch === 'riscv' ? 2 : 4;
  let count = 0;
  for (let at = 0; at < code.byteLength; at += size) {
    const word = size === 2 ? code.getUint16(at, true) : code.getUint32(at, !bigEndian);
    if (patterns.some(([mask, value]) => (word & mask) >>> 0 === value)) count++;
  }
  return count * size > code.byteLength * (size === 2 ? 0.05 : 0.02) ? 64 : 32;
}

// where the memory for programs begins, whatever is in it.
const harvard = ['avr', 'pic', '8051', 'i4004'];
const avrSizes = [[8, ''], [32, 'ATmega328p'], [64, 'ATmega640'], [128, 'ATmega1280']] as const;

function told({ windows }: Reading, sure: Proposal['sure']) {
  const rows = windows.flatMap((text) => text.split('\n'));
  const good = rows.filter(isInstruction);
  const counts = new Map<string, number>();
  for (const row of good) {
    const [name] = row.split(/\s/);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const most = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([name]) => name);
  const bad = (1 - good.length / rows.length) * 100;
  return `${sure === 'possible' ? 'It can be read as instructions' : 'It reads as instructions that repeat like those of a program'}, mostly ${most.join(', ')}. ${bad ? `${bad.toFixed(1)} % of them are invalid.` : 'None of them is invalid.'}`;
}

// which processors a file without a header can be for, and where it belongs in memory. `run` asks an engine that has any file open, and leaves
// it with another processor.
export function* proposeTargets(source: ByteSource, run: (command: string) => string): Generator<undefined, Proposal[], void> {
  const { kind, order } = lookAt(source);
  if (kind || order === 'empty' || order === 'packed') return [];
  const [places, strange] = placesOf(source);
  if (!places.length) return [];
  const code = new Uint8Array(WINDOW * places.length);
  places.forEach((place, i) => source.read(place, code.subarray(i * WINDOW, (i + 1) * WINDOW)));
  const marks = findMarks(source);
  const candidates: (Reading & { mark?: Mark })[] = yield* read(code, places, run, !!marks.length);
  for (const mark of marks) {
    const same = ({ decoder }: Reading) => decoder.arch === mark.arch && (decoder.bits === mark.bits || mark.arch in wide) && decoder.bigEndian === mark.bigEndian && !decoder.cpu;
    const reading = candidates.find(same);
    if (reading && !reading.mark) Object.assign(reading, { mark, score: reading.score + mark.worth });
  }
  candidates.sort((a, b) => b.score - a.score);
  const chosen: typeof candidates = [];
  for (const candidate of candidates) {
    if (!chosen.some(({ decoder }) => decoder.arch === candidate.decoder.arch)) chosen.push(candidate);
  }
  const [first] = chosen;
  if (!first || first.score < 1.2) return [];
  const likely = chosen.filter(({ score }) => score > Math.max(1, first.score * 0.35)).slice(0, 3);
  const lead = first.score - (chosen[1]?.score ?? 0);
  const bytes = new Uint8Array(Math.min(source.size, SEARCHED));
  source.read(0, bytes);
  const inside = (address: number, base: number) => address >= base && address < base + source.size;
  const proposals: Proposal[] = [];
  for (const { decoder, mark, ...reading } of likely) {
    const { arch, bigEndian } = decoder;
    const bits = mark?.bits ?? bitsOf(decoder, new DataView(code.buffer));
    const sure = proposals.length || strange && !mark ? 'possible' : lead > 3 ? 'very likely' : lead > 1 ? 'likely' : 'possible';
    const reasons = [mark?.reason, told({ decoder, ...reading }, sure)];
    let base = mark?.base;
    if (harvard.includes(arch)) base ??= 0;
    if (!mark?.fixed && !harvard.includes(arch)) {
      // the data of an arm can have the other byte order than its code.
      const found = findBase({ bytes, arch, bits, bigEndian }) ?? (arch === 'arm' ? findBase({ bytes, arch, bits, bigEndian: !bigEndian }) : undefined);
      yield;
      if (found && (mark?.entry === undefined || inside(mark.entry, found.base))) {
        base = found.base;
        reasons.push(found.hits > 3 ? `${found.hits} addresses in it lead to the beginning of a text or a function when it starts at ${hex(base)}.`
          : `Only ${found.hits} addresses in it say that it starts at ${hex(base)}.`);
      } else if (base === undefined) reasons.push('Nothing in it tells where it starts in memory.');
    }
    const cpu = arch === 'avr' ? (avrSizes.find(([kib]) => source.size <= kib * 1024)?.[1] ?? 'ATmega2560') || undefined : mark?.cpu ?? decoder.cpu;
    proposals.push({
      target: {
        arch, bits, bigEndian, cpu, base: base === undefined ? undefined : hex(base),
        entry: mark?.entry !== undefined && base !== undefined && inside(mark.entry, base) ? hex(mark.entry) : undefined,
      },
      sure, reasons: reasons.filter((reason) => reason !== undefined),
    });
  }
  return proposals;
}
