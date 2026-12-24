import type { RzDisasmLine } from '@/types/rizin';
import type { Address } from './analysisModel';
import { rowsByAddress } from './listing';

// jumps that share a line on screen: all to one target, or all from one switch.
export interface JumpGroup {
  // the target, or the switch where they fan out.
  hub: number;
  fans: boolean;
  // the other ends in the order of the listing.
  ends: { line: number; conditional: boolean }[];
  top: number;
  bottom: number;
  // the part that a jump without a condition runs along.
  solid: [number, number];
  // 0 is next to the code. none is left for a jump that crosses too many others.
  lane?: number;
}

export interface JumpLanes {
  // the groups of every lane from top to bottom. they don't overlap.
  lanes: JumpGroup[][];
  // the groups by the lines where they start or end.
  at: ReadonlyMap<number, JumpGroup[]>;
}

export const LANES = 8;

// the lanes that are taken in a range of lines. a tree over the lines keeps this quick for a function of 100,000.
function takenLanes(lines: number) {
  let size = 1;
  while (size < lines) size *= 2;
  // the lanes that fill a node, and those that touch it.
  const all = new Uint8Array(size * 2);
  const any = new Uint8Array(size * 2);
  return {
    between(top: number, bottom: number) {
      let used = 0;
      for (let from = top + size, to = bottom + size + 1; from < to; from >>= 1, to >>= 1) {
        if (from & 1) used |= any[from++];
        if (to & 1) used |= any[--to];
      }
      for (let node = (top + size) >> 1; node; node >>= 1) used |= all[node];
      for (let node = (bottom + size) >> 1; node; node >>= 1) used |= all[node];
      return used;
    },
    take(lane: number, top: number, bottom: number) {
      const bit = 1 << lane;
      for (let from = top + size, to = bottom + size + 1; from < to; from >>= 1, to >>= 1) {
        if (from & 1) { all[from] |= bit; any[from++] |= bit; }
        if (to & 1) { all[--to] |= bit; any[to] |= bit; }
      }
      for (let node = (top + size) >> 1; node; node >>= 1) any[node] |= bit;
      for (let node = (bottom + size) >> 1; node; node >>= 1) any[node] |= bit;
    },
  };
}

// the jumps between the lines of a listing. the shortest are next to the code.
export function jumpLanes(lines: RzDisasmLine[]): JumpLanes {
  const lanes: JumpGroup[][] = Array.from({ length: LANES }, () => []);
  const at = new Map<number, JumpGroup[]>();
  const jumps: number[] = [];
  lines.forEach(({ type, jump, refs }, line) => {
    if (jump === undefined ? refs.length && /jmp/.test(type) : !/call/.test(type)) jumps.push(line);
  });
  if (!jumps.length) return { lanes, at };

  const lineOf = rowsByAddress(lines);
  const byTarget = new Map<Address, JumpGroup>();
  const groups: JumpGroup[] = [];
  const open = (hub: number, fans: boolean) => {
    const group: JumpGroup = { hub, fans, ends: [], top: hub, bottom: hub, solid: [hub, hub] };
    groups.push(group);
    return group;
  };
  const add = (group: JumpGroup, line: number, conditional: boolean) => {
    group.ends.push({ line, conditional });
    group.top = Math.min(group.top, line);
    group.bottom = Math.max(group.bottom, line);
    if (!conditional) group.solid = [Math.min(group.solid[0], line), Math.max(group.solid[1], line)];
  };
  for (const line of jumps) {
    const { jump, fail, refs } = lines[line];
    if (jump === undefined) {
      const targets = new Set(refs.flatMap(({ type, addr }) => type === 'CODE' && lineOf.get(addr) !== undefined ? [lineOf.get(addr)!] : []));
      if (!targets.size) continue;
      const group = open(line, true);
      for (const to of [...targets].sort((a, b) => a - b)) add(group, to, false);
      continue;
    }
    const hub = lineOf.get(jump);
    if (hub === undefined) continue;
    let group = byTarget.get(jump);
    if (!group) byTarget.set(jump, group = open(hub, false));
    add(group, line, fail !== undefined);
  }

  const mark = (line: number, group: JumpGroup) => {
    const others = at.get(line);
    if (!others) at.set(line, [group]);
    else if (!others.includes(group)) others.push(group);
  };
  const taken = takenLanes(lines.length);
  for (const group of groups.sort((a, b) => (a.bottom - a.top) - (b.bottom - b.top) || a.top - b.top)) {
    mark(group.hub, group);
    for (const end of group.ends) mark(end.line, group);
    const used = taken.between(group.top, group.bottom);
    let lane = 0;
    while (used & 1 << lane) lane++;
    if (lane >= LANES) continue;
    taken.take(lane, group.top, group.bottom);
    group.lane = lane;
    lanes[lane].push(group);
  }
  for (const lane of lanes) lane.sort((a, b) => a.top - b.top);
  return { lanes, at };
}

// the first of them that does not end above a line.
export function firstFrom(groups: JumpGroup[], line: number) {
  let low = 0;
  let high = groups.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (groups[middle].bottom < line) low = middle + 1;
    else high = middle;
  }
  return low;
}
