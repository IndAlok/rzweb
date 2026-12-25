import { decodeInstructionComment } from './annotation.js';
import { armLeads } from './armOperands.js';
import { byRank, shareName, type FlagName } from './flagNames.js';
import { withSpace } from './flags.js';
import { address64, addressValue, requireAddress, visibleMapping, type Address } from './location.js';
import { parseNativeJson } from './nativeJson.js';

type Run = (command: string) => string;
type NativeRow = Record<string, unknown>;

const instructionLimit = 8192;
const totalLimit = 50000;

// what an address operand refers to. names survive a move, bare addresses do not.
interface Place {
  address: string;
  name: string;
  exact: boolean;
  // every name of the address, when flags name it.
  names?: FlagName[];
}

interface Instruction {
  address: string;
  offset: string;
  opcode: string;
  bytes: string;
  // the opcode with its address operand replaced by the operand's role.
  shape: string;
  targets: { jump?: Place; pointer?: Place; value?: Place };
}

interface Block {
  address: string;
  offset: string;
  size: number;
  instructions: number;
  jump?: Place;
  fail?: Place;
  // where a switch leads to, by the value.
  cases?: Record<string, Place>;
}

export interface FunctionEvidence {
  address: string;
  commands: string[];
  instructions: Instruction[];
  blocks: Block[];
}

export interface UnreadFunction {
  address: string;
  reason: string;
}

function record(value: unknown): value is NativeRow {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function records(run: Run, command: string): NativeRow[] {
  const text = run(command);
  const value: unknown = text.trim() ? parseNativeJson(text) : [];
  if (!Array.isArray(value) || !value.every(record)) throw new Error('Invalid native record list.');
  return value;
}

const text = (value: unknown) => typeof value === 'string' ? value : '';

// raw code that was mapped by hand has no header, and rizin refuses to report on one.
export const hasHeader = (run: Run) => records(run, 'oblj').length > 0;

interface Region {
  name: string;
  start: bigint;
  end: bigint;
}

// overlapping sections and repeated section names give no unique position, so
// addresses in them stay absolute.
export function sectionPositions(sections: NativeRow[]) {
  const regions: Region[] = [];
  const counts = new Map<string, number>();
  for (const item of sections) {
    const name = text(item.name);
    const start = addressValue(item.vaddr);
    const length = address64(item.vsize ?? item.size);
    if (!name || start == null || !length) continue;
    const end = BigInt(start) + BigInt(length);
    if (end <= BigInt(start)) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
    regions.push({ name, start: BigInt(start), end });
  }
  regions.sort((a, b) => a.start < b.start ? -1 : a.start === b.start ? 0 : 1);
  const maxEnd: bigint[] = [];
  for (const [index, region] of regions.entries()) {
    const previous = maxEnd[index - 1] ?? 0n;
    maxEnd.push(previous > region.end ? previous : region.end);
  }
  return (input: unknown) => {
    const address = addressValue(input);
    if (address == null) return null;
    const at = BigInt(address);
    let lo = 0;
    let hi = regions.length;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (regions[mid].start <= at) lo = mid + 1;
      else hi = mid;
    }
    let match: Region | undefined;
    for (let i = lo - 1; i >= 0 && maxEnd[i] > at; i--) {
      const region = regions[i];
      if (at >= region.end) continue;
      if (match) return null;
      match = region;
    }
    return match && counts.get(match.name) === 1
      ? match.name + '+0x' + (at - match.start).toString(16) : null;
  };
}

// a raw image has no sections. the place in its file stays the same at another base.
export function filePositions(maps: NativeRow[]) {
  const own = maps.filter(({ fd }) => fd === maps[0].fd);
  return (input: unknown) => {
    const address = addressValue(input);
    const map = address == null ? undefined : visibleMapping(own, address)?.map;
    return map?.delta ? 'file+0x' + (BigInt(map.delta) + BigInt(address!) - BigInt(map.from)).toString(16) : null;
  };
}

// a name that repeats the address says nothing about the contents.
const automatic = (name: string, address: string) =>
  new RegExp('(?:^|[^0-9a-f])0*' + address.slice(2) + '$', 'i').test(name);

function placeReader(run: Run, header: boolean) {
  const position = header ? sectionPositions(records(run, 'iSj')) : filePositions(records(run, 'omlj'));
  const known = new Map<string, Place>();
  const read = (address: string): Place => {
    const string: unknown = parseNativeJson(run('Cs.j @ ' + address).trim() || 'null');
    if (record(string) && addressValue(string.offset) === addressValue(address)) {
      return { address, name: JSON.stringify(decodeInstructionComment(text(string.name)) ?? ''), exact: true };
    }
    const names = records(run, 'fl.j @ ' + address).map(row => ({ name: text(row.name), size: Number(row.size) }))
      .filter(({ name }) => name && !/^(section|segment|str|sym\.)\./.test(name) && !automatic(name, address)).sort(byRank);
    if (names.length) return { address, name: names[0].name, exact: true, names };
    return { address, name: position(address) ?? address, exact: false };
  };
  return (address: string) => {
    let place = known.get(address);
    if (!place) known.set(address, place = read(address));
    return place;
  };
}

const literal = /\b0x[0-9a-f]+\b/gi;

function readFunction(run: Run, address: string, place: (address: string) => Place, { arch, immediates }: { arch: string; immediates: boolean }): FunctionEvidence {
  const commands = ['pdfj @ ' + address, 'afbj @ ' + address];
  const body: unknown = parseNativeJson(run(commands[0]));
  if (!record(body) || addressValue(body.addr) !== addressValue(address) || !Array.isArray(body.ops)) {
    throw new Error('Select a function start with complete native disassembly.');
  }
  if (body.ops.length > instructionLimit) throw new Error('This function exceeds ' + instructionLimit + ' instructions.');
  const start = BigInt(address);
  const offset = (at: string) => (BigInt(at) - start).toString();
  const own = new Set(body.ops.map(op => addressValue(op?.offset)));
  const target = (value: unknown): Place | undefined => {
    const at = addressValue(value);
    if (at == null) return undefined;
    const exact = requireAddress(at);
    return own.has(at) ? { address: exact, name: 'function+' + offset(exact), exact: true } : place(exact);
  };
  // rizin reports a pointer for plain numbers too. no image maps its first page.
  const mapped = (value: unknown) => {
    const found = target(value);
    return Boolean(found && BigInt(found.address) >= 0x1000n && !found.name.startsWith('0x'));
  };
  const leads = arch !== 'arm' ? null : armLeads(body.ops, Number(records(run, 'afij @ ' + address)[0]?.bits), (slot, size) => {
    const value = run('pv' + size + ' @ ' + slot).trim();
    return /^0x[0-9a-f]+$/.test(value) ? BigInt(value) : null;
  }, mapped);
  const instructions = body.ops.map(op => {
    if (!record(op) || typeof op.opcode !== 'string' || typeof op.bytes !== 'string') {
      throw new Error('Invalid instruction in native function report.');
    }
    const at = requireAddress(op.offset);
    const targets: Instruction['targets'] = {};
    let shape = op.opcode;
    const operand = (role: keyof Instruction['targets'], value: unknown) => {
      const found = target(value);
      if (!found) return;
      let next = shape.replace(literal, match => address64(match) === found.address ? '<' + role + '>' : match);
      if (role === 'pointer') next = next.replace(/\b(rip|eip|pc)\b[^\]]*/i, '$1 <pointer>');
      if (next === shape) return;
      shape = next;
      targets[role] = found;
    };
    operand('jump', op.jump);
    const lead = leads?.get(op);
    const place = lead && (lead.constant ? { address: lead.slot!, name: lead.constant, exact: true } : target(lead.address));
    if (place) {
      shape = lead.shape;
      targets.pointer = place;
    } else if (!leads) {
      // on arm this is often only an offset from a register.
      if (op.refptr === true) operand('pointer', op.ptr);
      else if (immediates && op.ptr != null && mapped(op.ptr)) operand('value', op.ptr);
    }
    return { address: at, offset: offset(at), opcode: op.opcode, bytes: op.bytes, shape, targets };
  });
  const index = new Map(instructions.map((row, i) => [row.address, i]));
  const blocks = records(run, commands[1]).map(row => {
    const at = requireAddress(row.addr);
    const size = Number(row.size);
    const first = index.get(at) ?? instructions.length;
    let next = first;
    while (next < instructions.length && BigInt(instructions[next].address) < BigInt(at) + BigInt(size)) next++;
    const cases = record(row.switch_op) && Array.isArray(row.switch_op.cases) ? row.switch_op.cases as NativeRow[] : [];
    return {
      address: at, offset: offset(at), size, instructions: next - first, jump: target(row.jump), fail: target(row.fail),
      ...(cases.length && { cases: Object.fromEntries(cases.map(item => [String(item.value), target(item.jump)!])) }),
    };
  });
  return { address, commands, instructions, blocks };
}

export function captureFunctions(run: Run, addresses: Address[]): (FunctionEvidence | UnreadFunction)[] {
  const header = hasHeader(run);
  const place = placeReader(run, header);
  const info: unknown = header ? parseNativeJson(run('iIj').trim() || 'null') : null;
  const file = record(info) ? info : { arch: run('e asm.arch').trim() };
  // 64-bit position-independent code never holds an address in an immediate.
  const target = { arch: text(file.arch), immediates: !(file.pie === true && file.bits === 64) };
  let left = totalLimit;
  return withSpace(run, '*', () => addresses.map(input => {
    const address = requireAddress(input);
    if (left <= 0) return { address, reason: 'More than ' + totalLimit + ' instructions differ.' };
    try {
      const evidence = readFunction(run, address, place, target);
      left -= evidence.instructions.length;
      return evidence;
    } catch (error) {
      return { address, reason: error instanceof Error ? error.message : String(error) };
    }
  }));
}

// pairs of indexes that form a longest common subsequence, or null when the
// table would be too large.
export function align(left: string[], right: string[]): [number, number][] | null {
  const ids = new Map<string, number>();
  const [a, b] = [left, right].map(keys => keys.map(key => {
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key);
  }));
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const rows = a.length - head - tail;
  const columns = b.length - head - tail;
  if (rows * columns > instructionLimit ** 2) return null;
  const pairs: [number, number][] = Array.from({ length: head }, (_, i) => [i, i]);
  // 1 drops a row, 2 drops a column, 0 keeps both.
  const steps = new Uint8Array(rows * columns);
  let below = new Uint32Array(columns + 1);
  for (let i = rows - 1; i >= 0; i--) {
    const current = new Uint32Array(columns + 1);
    for (let j = columns - 1; j >= 0; j--) {
      if (a[head + i] === b[head + j]) current[j] = below[j + 1] + 1;
      else {
        current[j] = Math.max(below[j], current[j + 1]);
        steps[i * columns + j] = below[j] >= current[j + 1] ? 1 : 2;
      }
    }
    below = current;
  }
  for (let i = 0, j = 0; i < rows && j < columns;) {
    const step = steps[i * columns + j];
    if (step === 0) pairs.push([head + i, head + j]);
    if (step !== 2) i++;
    if (step !== 1) j++;
  }
  for (let i = tail; i > 0; i--) pairs.push([a.length - i, b.length - i]);
  return pairs;
}

export type InstructionStatus = 'unchanged' | 'moved' | 'encoding changed' | 'address changed' | 'changed' | 'added' | 'removed';
export interface InstructionDifference {
  status: InstructionStatus;
  baseline?: Instruction;
  current?: Instruction;
}

export interface BlockDifference {
  status: 'unchanged' | 'moved' | 'changed' | 'added' | 'removed';
  baseline?: Block;
  current?: Block;
  // where it leads to, or how much code it has.
  changes?: ('jump' | 'fail' | 'cases' | 'size')[];
}

const roles = ['jump', 'pointer', 'value'] as const;

// counterparts tells which functions belong together, so that a call of a renamed one is no difference.
export function compareFunctionEvidence(baseline: FunctionEvidence, current: FunctionEvidence, counterparts?: Map<string, string>) {
  const inside = (place?: Place) => place?.name.startsWith('function+');
  // a call to another function anchors the alignment. a branch inside this one
  // has a distance that shifts with every inserted instruction.
  const key = (row: Instruction) => row.shape + roles.map(role => {
    const place = row.targets[role];
    return place?.exact && !inside(place) ? ' ' + place.name : '';
  }).join('');
  const pairs = align(baseline.instructions.map(key), current.instructions.map(key)) ?? [];
  // how many paired instructions come before an offset.
  const rank = (side: 0 | 1, rows: Instruction[]) => {
    const paired = new Set(pairs.map(pair => pair[side]));
    const ranks = new Map<string, number>();
    let before = 0;
    for (const [index, row] of rows.entries()) {
      ranks.set('function+' + row.offset, before);
      if (paired.has(index)) before++;
    }
    return ranks;
  };
  const left = rank(0, baseline.instructions);
  const right = rank(1, current.instructions);
  const compare = (a?: Place, b?: Place, literals = false) => {
    if (!a || !b) return a === b ? 'same' : 'different';
    if (literals && a.address === b.address) return 'same';
    if (inside(a) && inside(b)) return left.get(a.name) === right.get(b.name) ? 'same' : 'different';
    const counterpart = counterparts?.get(a.address);
    if (counterpart) return counterpart === b.address ? 'same' : 'different';
    if (a.names && b.names ? shareName(a.names, b.names) : a.name === b.name) return 'same';
    return a.exact && b.exact ? 'different' : 'unknown';
  };
  const judge = (a: Instruction, b: Instruction): InstructionStatus => {
    // the same number can lie inside a section on one side only.
    if (a.shape !== b.shape && a.opcode !== b.opcode) return 'changed';
    const results = roles.filter(role => role !== 'value' || a.shape === b.shape)
      .map(role => compare(a.targets[role], b.targets[role], role === 'value'));
    if (results.includes('different')) return 'changed';
    const identical = a.bytes === b.bytes && a.opcode === b.opcode;
    if (results.includes('unknown') && !identical) return 'address changed';
    if (a.bytes === b.bytes) return 'unchanged';
    return Object.keys(a.targets).length ? 'moved' : 'encoding changed';
  };
  const rows: InstructionDifference[] = [];
  let i = 0;
  let j = 0;
  const gap = (endA: number, endB: number) => {
    const old = baseline.instructions.slice(i, endA);
    const next = current.instructions.slice(j, endB);
    const name = (row: Instruction) => row.opcode.split(' ')[0];
    const edits = align(old.map(name), next.map(name)) ?? [];
    let a = 0;
    let b = 0;
    for (const [x, y] of [...edits, [old.length, next.length]]) {
      for (; a < x; a++) rows.push({ status: 'removed', baseline: old[a] });
      for (; b < y; b++) rows.push({ status: 'added', current: next[b] });
      if (x < old.length) rows.push({ status: judge(old[a], next[b]), baseline: old[a++], current: next[b++] });
    }
  };
  for (const [x, y] of pairs) {
    gap(x, y);
    const [a, b] = [baseline.instructions[x], current.instructions[y]];
    rows.push({ status: judge(a, b), baseline: a, current: b });
    i = x + 1;
    j = y + 1;
  }
  gap(baseline.instructions.length, current.instructions.length);
  const known = [baseline, current].map((side, i) => new Set(pairs.map(pair => side.instructions[pair[i]].offset)));
  const waiting = new Set(current.blocks);
  const partners = new Map<Block, Block>();
  // blocks belong together when their first instructions do, or else when the same paired instructions come before them.
  for (const exact of [true, false]) {
    const byRank = new Map<number | undefined, Block[]>();
    for (const block of waiting) {
      if (exact && !known[1].has(block.offset)) continue;
      const before = right.get('function+' + block.offset);
      if (!byRank.has(before)) byRank.set(before, []);
      byRank.get(before)!.push(block);
    }
    for (const block of baseline.blocks) {
      if (partners.has(block) || (exact && !known[0].has(block.offset))) continue;
      const partner = byRank.get(left.get('function+' + block.offset))?.shift();
      if (partner) partners.set(block, partner);
      if (partner) waiting.delete(partner);
    }
  }
  const leadsElsewhere = (a?: Place, b?: Place) => inside(a) !== inside(b) || compare(a, b) === 'different';
  const blocks = baseline.blocks.map((old): BlockDifference => {
    const block = partners.get(old);
    if (!block) return { status: 'removed', baseline: old };
    const values = Object.keys({ ...old.cases, ...block.cases });
    const changes: BlockDifference['changes'] = (['jump', 'fail'] as const).filter(role => leadsElsewhere(old[role], block[role]));
    if (values.some(value => leadsElsewhere(old.cases?.[value], block.cases?.[value]))) changes.push('cases');
    if (old.instructions !== block.instructions) changes.push('size');
    return { baseline: old, current: block,
      ...(changes.length ? { status: 'changed', changes } : { status: old.offset === block.offset ? 'unchanged' : 'moved' }) };
  });
  for (const block of waiting) blocks.push({ status: 'added', current: block });
  const at = ({ baseline: old, current: block }: BlockDifference) => Number((block ?? old)!.offset);
  blocks.sort((a, b) => at(a) - at(b));
  return { baseline: baseline.address, current: current.address, rows, blocks,
    blocksEqual: blocks.every(({ status, changes }) => status !== 'added' && status !== 'removed' && !changes?.some(change => change !== 'size')) };
}
