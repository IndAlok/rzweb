import { literal, OutputTooLarge } from './command.js';
import { address64, addressValue, requireAddress, type Address } from './location.js';
import { parseNativeJson, reportsAt } from './nativeJson.js';
import type { Counts } from './passes.js';
import { editSection, readSection } from './revision.js';

type Run = (command: string) => string;

// what no command of rizin can change is changed in the text of the project.
export interface ProjectText {
  save: () => Uint8Array;
  load: (project: Uint8Array) => void | Promise<void>;
}

export interface Block {
  addr: Address;
  size: number;
  jump?: Address;
  fail?: Address;
  switch_op?: object;
  fcns?: Address[];
}

interface Step {
  offset: Address;
  size: number;
  type?: string;
  jump?: Address;
  fail?: Address;
}

interface Reference {
  from: Address;
  to: Address;
  type: string;
}

function rows<Row>(run: Run, command: string): Row[] {
  const result: unknown = parseNativeJson(run(command));
  if (!Array.isArray(result)) throw new Error('Invalid native output for ' + command);
  return result;
}

export function countAnalysis(run: Run): Counts {
  const { fcns, xrefs } = parseNativeJson(run('aaij')) as Record<'fcns' | 'xrefs', number>;
  // the percentage of rizin counts data as code that has a function.
  const code = rows<{ from: Address; to: Address; perm: string }>(run, 'omlj').filter(map => map.perm.includes('x'))
    .reduce((sum, map) => sum + Number(BigInt(map.to) - BigInt(map.from)), 0);
  // code that two functions share counts twice.
  return { functions: fcns, references: xrefs, coverage: code ? Math.min(Math.floor(100 * Number(run('afl+')) / code), 100) : null };
}

const hex = (at: bigint) => '0x' + at.toString(16);
const startOf = (block: Block) => BigInt(block.addr);
const endOf = (block: Block) => BigInt(block.addr) + BigInt(block.size);
const covers = (block: Block, at: bigint) => at >= startOf(block) && at < endOf(block);
const same = (a?: Address, b?: Address) => address64(a) === address64(b);
export const blocksOf = (run: Run, at: string) => rows<Block>(run, 'afbj @ ' + at);
export const everyBlock = (run: Run) => rows<Block>(run, 'ablj').filter(block => block.fcns?.length);

// rizin can keep a block after its function is gone, and then it takes the old block instead of reading the code.
// a project that is opened again has none of those.
export async function dropLostBlocks(run: Run, project: ProjectText) {
  if (rows<Block>(run, 'ablj').some(block => !block.fcns?.length)) await project.load(project.save());
}

// the starts of the functions that have the instruction at an address.
export function ownersOf(blocks: Block[], at: Address) {
  return [...new Set(blocks.filter(block => covers(block, BigInt(at))).flatMap(block => block.fcns ?? []).map(requireAddress))];
}

const callersOf = (run: Run, blocks: Block[], at: string) => rows<Reference>(run, 'axtj @ ' + at)
  .filter(ref => /^(?:CODE|CALL)$/.test(ref.type)).flatMap(ref => ownersOf(blocks, ref.from)).filter(caller => caller !== at);

const drop = (run: Run, { from, to }: Reference) => run('ax- ' + address64(to) + ' ' + address64(from));

// references that start in code no function has any more, and the old targets of branches in code that was built again.
export function dropReferences(run: Run, before: Block[], rebuilt: string[] = []) {
  const now = everyBlock(run);
  const sizes = new Map(now.map(block => [String(block.addr), block.size]));
  const cut = before.filter(block => (sizes.get(String(block.addr)) ?? 0) < block.size);
  const again = now.filter(block => block.fcns?.some(at => rebuilt.includes(requireAddress(at))));
  if (!cut.length && !again.length) return;
  const branches: Reference[] = [];
  for (const ref of rows<Reference>(run, 'axlj')) {
    const at = BigInt(ref.from);
    if (cut.some(block => covers(block, at)) && !now.some(block => covers(block, at))) drop(run, ref);
    else if (/^(?:CODE|CALL)$/.test(ref.type) && again.some(block => covers(block, at))) branches.push(ref);
  }
  reportsAt(run, 'aoj 1', branches.map(ref => address64(ref.from)!)).forEach(([op], i) => {
    if (op.jump != null && !same(op.jump as Address, branches[i].to) && !same(op.fail as Address, branches[i].to)) drop(run, branches[i]);
  });
}

type Mark = { offset: Address; size: number };

// only this list has the sizes of records.
export const recordMarks = (run: Run) => [...run('Cfl').matchAll(/^(0x[0-9a-f]+) format (\d+) (.*)$/gm)]
  .map(([, at, size, name]) => ({ offset: addressValue(at)!, type: 'Cf' as const, name, size: Number(size) }));

// rizin makes no records itself, and its own data marks have no name.
const marksByHand = (run: Run): Mark[] =>
  [...rows<Mark & { name: string }>(run, 'Cdlj').filter(mark => mark.name), ...recordMarks(run)];

// data neither jumps nor calls, but the search for references also decodes bytes that were marked by hand.
export function dropDataBranches(run: Run, made?: Mark[]) {
  try {
    const marks: Block[] = [];
    for (const { offset, size } of made ?? marksByHand(run)) {
      const last = marks[marks.length - 1] as Block | undefined;
      if (last && endOf(last) === BigInt(offset)) last.size += size;
      else marks.push({ addr: offset, size });
    }
    if (!marks.length) return;
    const blocks = everyBlock(run);
    for (const ref of rows<Reference>(run, 'axlj')) {
      const at = BigInt(ref.from);
      if (/^(?:CODE|CALL)$/.test(ref.type) && marks.some(mark => covers(mark, at)) && !blocks.some(block => covers(block, at))) drop(run, ref);
    }
  } catch (error) {
    // with more records than a report can hold they stay, as natively.
    if (!(error instanceof OutputTooLarge)) throw error;
  }
}

// rizin reads whole pages of 8 kb. what it finds outside the ranges is taken back.
export function findReferences(run: Run, ranges: [first: bigint, end: bigint][]) {
  if (!ranges.length) return;
  const read = () => rows<Reference>(run, 'axlj');
  const place = ({ from, to }: Reference) => address64(from) + ' ' + address64(to);
  const known = new Set(read().map(place));
  for (const [first, end] of ranges) run('aar @e:analysis.in=range,analysis.from=' + hex(first) + ',analysis.to=' + hex(end));
  for (const ref of read()) {
    if (!known.has(place(ref)) && !ranges.some(([first, end]) => BigInt(ref.from) >= first && BigInt(ref.from) < end)) drop(run, ref);
  }
}

interface Variable {
  name: string;
  kind?: string;
  storage: { type: string; stack?: number };
  accs?: object[];
  manual_name?: boolean;
  manual_type?: boolean;
  origin?: string;
  cmt?: string;
}

interface FunctionEntry {
  vars?: Variable[];
  manual_type?: boolean;
  debuginfo?: boolean;
  noreturn?: boolean;
  [field: string]: unknown;
}

// wide numbers stay as they are written. no text of rizin holds a zero byte.
const parseEntry = (text: string) => JSON.parse(text.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c))
  .replace(/"(?:[^"\\]|\\.)*"|-?\d{16,}/g, token => (token.startsWith('"') ? token : `"\\u0000${token}"`))) as FunctionEntry;
const printEntry = (entry: FunctionEntry) => JSON.stringify(entry).replace(/"\\u0000(-?\d+)"/g, '$1').replace(/\\/g, '\\\\');

function editEntries(project: Uint8Array, starts: string[], change: (entry: FunctionEntry, at: string) => FunctionEntry) {
  return editSection(project, '/core/analysis/functions', text => text.split('\n').map(line => {
    const at = line.slice(0, line.indexOf('='));
    return starts.includes(at) ? at + '=' + printEntry(change(parseEntry(line.slice(at.length + 1)), at)) : line;
  }).join('\n'));
}

// the functions with a name or a type that was set by hand. only the saved project tells them apart.
export function functionsByHand(project: Uint8Array) {
  return (readSection(project, '/core/analysis/functions') ?? '').split('\n').flatMap(line => {
    if (!line.includes('"manual_')) return [];
    const at = line.slice(0, line.indexOf('='));
    // a variable can have such a name too.
    const { name, manual_name, manual_type } = parseEntry(line.slice(at.length + 1));
    return manual_name || manual_type
      ? [{ address: requireAddress(at), name: manual_name ? String(name) : undefined, typed: Boolean(manual_type) }] : [];
  });
}

export const namedFunctions = (project: Uint8Array) =>
  functionsByHand(project).flatMap(({ address, name }) => name === undefined ? [] : [{ address, name }]);

// the extent of a function comes from its code, its name, type and variables from what is known about it.
const kept = ['name', 'type', 'cc', 'manual_name', 'manual_type', 'debuginfo', 'variadic', 'imports', 'labels'];

function mergeEntry(old: FunctionEntry, now: FunctionEntry): FunctionEntry {
  const place = (item: Variable) => JSON.stringify(item.storage);
  const found = new Map(now.vars?.map(item => [place(item), item]));
  const typed = old.manual_type || old.debuginfo;
  const isArgument = ({ kind, storage }: Variable) => kind === 'formal_parameter' || storage.type === 'reg' || (storage.stack ?? 0) > 0;
  const own = (old.vars ?? []).flatMap(item => {
    const again = found.get(place(item));
    if (again) return [{ ...item, ...(item.accs && { accs: again.accs }) }];
    return item.manual_name || item.manual_type || item.origin || item.cmt || (typed && isArgument(item)) ? [item] : [];
  });
  const places = new Set(old.vars?.map(place));
  const names = new Set(own.map(item => item.name));
  const added = (now.vars ?? []).filter(item => !places.has(place(item)) && !(typed && isArgument(item)));
  for (const item of added) while (names.has(item.name)) item.name += '_';
  const vars = [...own, ...added];
  return { ...now, ...Object.fromEntries(kept.map(field => [field, old[field]])), vars: vars.length ? vars : undefined };
}

function keepEntries(before: Uint8Array, after: Uint8Array, starts: string[]) {
  const old = new Map<string, FunctionEntry>();
  editEntries(before, starts, (entry, at) => {
    old.set(at, entry);
    return entry;
  });
  return editEntries(after, starts, (entry, at) => {
    const saved = old.get(at);
    return saved ? mergeEntry(saved, entry) : entry;
  });
}

interface Shape {
  offset: Address;
  name: string;
  noreturn?: boolean;
}

function shapeOf(run: Run, at: string) {
  const found = rows<Shape>(run, 'afij @ ' + at).find(fn => address64(fn.offset) === at);
  if (!found) throw new Error('Rizin found no function at ' + at + '.');
  return found;
}

// builds functions from their code again. one that starts or stops returning changes its callers too.
export async function rebuildFunctions(run: Run, project: ProjectText, starts: string[]) {
  if (!starts.length) return;
  const before = project.save();
  const blocks = everyBlock(run);
  const rebuilt = new Set<string>();
  for (let next = new Set(starts); next.size;) {
    const old = [...next].map(at => ({ at, ...shapeOf(run, at) }));
    for (const { at } of old) run('afb-* @ ' + at + ';af- @ ' + at);
    await dropLostBlocks(run, project);
    next = new Set();
    for (const { at, name, noreturn } of old) {
      // the functions that it calls stay as they are.
      run('af ' + (/^[\w.]+$/.test(name) ? name + ' ' : '') + '@e:analysis.calls=false @ ' + at);
      rebuilt.add(at);
      if (shapeOf(run, at).noreturn !== noreturn) for (const caller of callersOf(run, blocks, at)) next.add(caller);
    }
  }
  dropReferences(run, blocks, [...rebuilt]);
  const owned = (list: Block[]) => list.filter(block => block.fcns!.some(at => rebuilt.has(requireAddress(at))));
  const old = owned(blocks);
  findReferences(run, owned(everyBlock(run)).filter(block => !old.some(item => startOf(item) <= startOf(block) && endOf(item) >= endOf(block)))
    .map(block => [startOf(block), endOf(block)]));
  const after = project.save();
  const merged = keepEntries(before, after, [...rebuilt]);
  if (merged !== after) await project.load(merged);
}

const quietFunctions = (run: Run) => new Set(rows<Shape>(run, 'aflj').filter(fn => fn.noreturn).map(fn => requireAddress(fn.offset)));
const codeOf = (run: Run, blocks: Block[]) =>
  reportsAt(run, 'pDj', blocks.map(block => requireAddress(block.addr) + ' ' + block.size), true) as unknown as Step[][];

// says whether a function never returns, and builds its callers again.
export async function markNoReturn(run: Run, project: ProjectText, at: string, value: boolean) {
  const blocks = everyBlock(run);
  if (value) {
    run('tn ' + at);
    return rebuildFunctions(run, project, [...new Set(callersOf(run, blocks, at))]);
  }
  // the type database says it of names such as exit.
  const { name } = shapeOf(run, at);
  for (const item of rows<string>(run, 'tnj')) if (item === name || item === name.split('.').pop()) run('tn- ' + literal(item));
  // a caller that ends with this call was marked by the analysis. rizin has no command that takes such a mark back.
  const quiet = quietFunctions(run);
  const leaves = (caller: string) => {
    const own = blocks.filter(block => block.fcns?.some(fn => same(fn, caller)));
    return codeOf(run, own).some(steps => steps.slice(-2).some(({ type = '', jump }) =>
      /^c?ret$|^ill$/.test(type) || (type === 'jmp' && jump != null && !own.some(block => covers(block, BigInt(jump))))));
  };
  const cleared = [at];
  const callers = new Set<string>();
  for (const callee of cleared) {
    for (const caller of callersOf(run, blocks, callee)) {
      callers.add(caller);
      if (quiet.has(caller) && !cleared.includes(caller) && !leaves(caller)) cleared.push(caller);
    }
  }
  const marks = new RegExp('^addr\\.(?:' + cleared.map(start => start.slice(2)).join('|') + ')\\.noreturn=.*\n', 'gm');
  const unmarked = editSection(project.save(), '/core/analysis/noreturn', text => text.replace(marks, ''));
  await project.load(editEntries(unmarked, cleared, entry => ({ ...entry, noreturn: undefined })));
  await rebuildFunctions(run, project, [...callers]);
}

const wide = (at?: Address) => (at == null ? undefined : BigInt(at));

interface Edges {
  jump?: bigint;
  fail?: bigint;
}

// where the code goes from an instruction that ends a block, or null when the next one follows it.
function branchOf({ type = '', jump, fail }: Step, quiet: Set<string>): Edges | null {
  if (/^(?:mc|rc|uc|c)jmp$/.test(type)) return { jump: wide(jump), fail: wide(fail) };
  if (type === 'jmp') return { jump: wide(jump) };
  if (/^(?:u|r|i|ir|m)jmp$|^(?:ret|ill|trap|switch)$/.test(type)) return {};
  return type.endsWith('call') && jump != null && quiet.has(requireAddress(jump)) ? {} : null;
}

// a branch can have one more instruction after it in a delay slot.
const lastBranch = (steps: Step[], quiet: Set<string>) =>
  steps.slice(-2).reduce<Edges | null>((found, step) => branchOf(step, quiet) ?? found, null);

interface Piece extends Edges {
  start: bigint;
  end: bigint;
}

// follows the code from the given places. bytes that nothing leads to come last, up to the end.
function trace(run: Run, places: bigint[], first: bigint, end: bigint, quiet: Set<string>) {
  const data = rows<{ offset: Address; size: number }>(run, 'Cdlj').map(mark => ({ addr: mark.offset, size: mark.size }));
  const steps = new Map<bigint, Step>();
  const read = (at: bigint) => {
    if (!steps.has(at) && at < end) {
      const size = end - at < 256n ? end - at : 256n;
      const list = rows<Step>(run, 'pDj ' + size + ' @ ' + hex(at));
      // the last one can be cut off.
      if (at + size < end) list.pop();
      for (const step of list) steps.set(BigInt(step.offset), step);
    }
    const step = steps.get(at);
    if (data.some(mark => covers(mark, at))) throw new Error(hex(at) + ' is marked as data. Clear the mark or choose another end.');
    if (!step?.type || at + BigInt(step.size) > end) throw new Error('There is no whole instruction at ' + hex(at) + '.');
    return { step, next: at + BigInt(step.size) };
  };
  const seen = new Map<bigint, { next: bigint; branch: Edges | null }>();
  const starts = new Set(places);
  const outside = new Set<bigint>();
  const queue = [...starts];
  let reached = first;
  for (let i = 0; i < queue.length; i++) {
    for (let at = queue[i]; at < end && !seen.has(at);) {
      const { step, next: after } = read(at);
      const branch = branchOf(step, quiet);
      let next = after;
      const [op] = branch ? rows<{ delay?: number }>(run, 'aoj 1 @ ' + hex(at)) : [];
      for (let slots = op?.delay ?? 0; slots > 0; slots--) next = read(next).next;
      seen.set(at, { next, branch });
      if (next > reached) reached = next;
      for (const target of [branch?.jump, branch?.fail]) {
        if (target === undefined || starts.has(target)) continue;
        if (target < first || target >= end) outside.add(target);
        else {
          starts.add(target);
          queue.push(target);
        }
      }
      if (branch) break;
      at = next;
    }
    if (i === queue.length - 1 && reached < end) {
      starts.add(reached);
      queue.push(reached);
    }
  }
  const pieces = [...starts].map((start): Piece => {
    for (let at = start;;) {
      const { next, branch } = seen.get(at)!;
      if (branch) return { start, end: next, ...branch };
      if (next === end) return { start, end };
      if (starts.has(next)) return { start, end: next, jump: next };
      at = next;
    }
  });
  return { pieces, outside };
}

const none = '0xffffffffffffffff';

async function putBlocks(run: Run, project: ProjectText, at: string, pieces: Piece[], old: Block[] = []) {
  for (const block of old) run('afb- @ ' + address64(block.addr));
  await dropLostBlocks(run, project);
  for (const { start, end, jump, fail } of pieces) {
    run(['afb+', at, hex(start), end - start, jump === undefined ? none : hex(jump), fail === undefined ? none : hex(fail)].join(' '));
  }
}

// rizin replaces a block in every function that has it.
function requireOwn(blocks: Block[], at: string, start: bigint, end = start + 1n) {
  for (const block of blocks) {
    const other = startOf(block) < end && endOf(block) > start && block.fcns!.find(fn => !same(fn, at));
    if (other) throw new Error('The block at ' + address64(block.addr) + ' belongs to the function at ' + address64(other) + '.');
  }
}

// moves the end of a function to a later address.
async function growFunction(run: Run, project: ProjectText, at: string, end: bigint) {
  const every = everyBlock(run);
  const quiet = quietFunctions(run);
  const blocks = blocksOf(run, at);
  const limit = blocks.reduce((last, block) => (endOf(block) > last ? endOf(block) : last), 0n);
  const code = codeOf(run, blocks);
  const places: bigint[] = [];
  const edges = new Map<Block, Edges>();
  let first = limit;
  blocks.forEach((block, i) => {
    if (block.switch_op || !code[i].length) return;
    const branch = lastBranch(code[i], quiet);
    // the last block goes on when its code does.
    if (!branch && endOf(block) === limit && block.jump == null) first = startOf(block);
    const found: Edges = { jump: wide(block.jump), fail: wide(block.fail) };
    for (const side of ['jump', 'fail'] as const) {
      const target = branch?.[side];
      if (found[side] !== undefined || target === undefined || target < limit || target >= end) continue;
      found[side] = target;
      places.push(target);
      edges.set(block, found);
    }
  });
  if (first < limit || !places.length) places.unshift(first);
  const { pieces, outside } = trace(run, places, first, end, quiet);
  const added = pieces.map((piece): [bigint, bigint] => [piece.start, piece.end]);
  // a branch into the middle of an older block splits it.
  blocks.forEach((block, i) => {
    const cuts = block.switch_op ? [] : code[i].map(step => BigInt(step.offset)).filter(start => outside.has(start) && start !== startOf(block));
    if (!cuts.length && !edges.has(block)) return;
    const last = edges.get(block) ?? { jump: wide(block.jump), fail: wide(block.fail) };
    [startOf(block), ...cuts].forEach((start, n) => pieces.push(n < cuts.length
      ? { start, end: cuts[n], jump: cuts[n] } : { start, end: endOf(block), ...last }));
  });
  for (const piece of pieces) requireOwn(every, at, piece.start, piece.end);
  await putBlocks(run, project, at, pieces, blocks.filter(block => pieces.some(piece => piece.start === startOf(block))));
  findReferences(run, added);
}

// afu leaves a function alone on arm.
async function cutFunction(run: Run, project: ProjectText, at: string, end: bigint) {
  const every = everyBlock(run);
  const cut = blocksOf(run, at).filter(block => startOf(block) < end && endOf(block) > end);
  const split = codeOf(run, cut).flat().find(({ offset, size }) => BigInt(offset) < end && BigInt(offset) + BigInt(size) > end);
  if (split) {
    throw new Error('The instruction at ' + address64(split.offset) + ' goes on to ' + hex(BigInt(split.offset) + BigInt(split.size)) +
      '. Take the start or the end of it.');
  }
  run('afu ' + hex(end) + ' @ ' + at);
  const inside = (target?: Address) => (target != null && BigInt(target) < end ? BigInt(target) : undefined);
  const old = blocksOf(run, at).filter(block => endOf(block) > end || [block.jump, block.fail].some(target => target != null && inside(target) == null));
  for (const block of old) requireOwn(every, at, startOf(block));
  await putBlocks(run, project, at, old.filter(block => startOf(block) < end).map(block => (endOf(block) > end
    ? { start: startOf(block), end } : { start: startOf(block), end: endOf(block), jump: inside(block.jump), fail: inside(block.fail) })), old);
}

// moves the end of a function and keeps its name, variables and notes.
export async function moveEnd(run: Run, project: ProjectText, at: string, limit: Address, end: bigint) {
  const before = everyBlock(run);
  if (end > BigInt(limit)) await growFunction(run, project, at, end);
  else await cutFunction(run, project, at, end);
  dropReferences(run, before);
}

export interface NewBlock {
  address: Address;
  size: number;
  // the last instruction decides without them.
  jump?: Address;
  fail?: Address;
}

export async function addBlock(run: Run, project: ProjectText, at: string, { address, size, jump, fail }: NewBlock) {
  const start = BigInt(requireAddress(address));
  const end = start + BigInt(size);
  const other = everyBlock(run).find(block => startOf(block) < end && endOf(block) > start);
  if (other) throw new Error('These bytes overlap the block at ' + address64(other.addr) + '.');
  const code = rows<Step>(run, 'pDj ' + size + ' @ ' + hex(start));
  const last = code[code.length - 1];
  if (!last || code.some(step => !step.type) || BigInt(last.offset) + BigInt(last.size) !== end) {
    throw new Error('These bytes are not made of whole instructions.');
  }
  const follows = blocksOf(run, at).some(block => startOf(block) === end);
  const edges = lastBranch(code, quietFunctions(run)) ?? { jump: follows ? end : undefined };
  await putBlocks(run, project, at, [{ start, end, jump: wide(jump) ?? edges.jump, fail: wide(fail) ?? edges.fail }]);
  findReferences(run, [[start, end]]);
}

export async function removeBlock(run: Run, project: ProjectText, at: string, address: Address) {
  const start = requireAddress(address);
  const every = everyBlock(run);
  if (start === at) throw new Error('A function needs its first block. Remove the function instead.');
  const block = every.find(item => same(item.addr, start) && item.fcns!.some(fn => same(fn, at)));
  if (!block) throw new Error('No block of this function starts at ' + start + '.');
  requireOwn(every, at, BigInt(start));
  await putBlocks(run, project, at, [], [block]);
  dropReferences(run, every);
}
