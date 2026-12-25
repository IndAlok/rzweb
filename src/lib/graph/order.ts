import { grouped, type Groups } from './layers';

export interface Cells {
  count: number;
  // how many layers there are, and the layer of each cell: a block, or a place where a long edge passes.
  layers: number;
  layer: ArrayLike<number>;
  // the links between two neighbouring layers.
  upper: ArrayLike<number>;
  lower: ArrayLike<number>;
  // the upper end of an edge that goes back stands beside its target. [end, block], the longest edge first.
  ends: readonly (readonly [number, number])[];
}

// links that are looked at before the best order so far has to do. the same graph always gets the same picture.
const WORK = 1e6;
const PATIENCE = 3;

// the cells of every layer from left to right, with few crossings between the layers.
export function orderOf({ count, layers, layer, upper, lower, ends }: Cells): number[][] {
  const down = grouped(count, upper);
  const up = grouped(count, lower);
  const position = new Int32Array(count);
  // the places of the neighbours of a cell, sorted. same numbering as the links.
  const below = new Int32Array(upper.length);
  const above = new Int32Array(upper.length);
  const next = new Int32Array(count);
  const side = new Int8Array(count);
  const beside: number[][] = [];
  for (const [end, block] of ends) {
    side[end] = -1;
    (beside[block] ??= []).push(end);
  }

  // rows without the ends that stand beside a block, and with them.
  const rows: number[][] = Array.from({ length: layers }, () => []);
  const cells: number[][] = Array.from({ length: layers }, () => []);
  // counts the changes of a row. nothing is worked out again before a row beside it has changed.
  const version = new Int32Array(layers + 2);
  const looked = new Int32Array(layers * 2).fill(-1);
  const sorted = new Int32Array(layers * 4).fill(-1);
  const swapped = new Int32Array(layers).fill(-1);
  const counted = new Int32Array(layers).fill(-1);
  const crossings = new Int32Array(layers);
  let work = 0;
  start();
  for (let at = 0; at < layers; at++) number(at);

  const tree = new Int32Array(cells.reduce((most, row) => Math.max(most, row.length), 0) + 1);
  const key = new Float64Array(count);
  let best = cells.map(row => row.slice());
  let fewest = all();
  let tired = 0;
  for (let round = 0; fewest && tired < PATIENCE && work < WORK; round++) {
    for (let i = 0; i < layers; i++) sort(round % 2 ? layers - 1 - i : i, round % 2 === 0, round % 4 > 1);
    for (let pass = 0; pass < 4 && swap(); pass++);
    const crossed = all();
    tired = crossed < fewest * 0.98 ? 0 : tired + 1;
    if (crossed < fewest) {
      fewest = crossed;
      best = cells.map(row => row.slice());
    }
  }
  return best;

  // whether one of these rows is another one than the last time. their versions only grow.
  function fresh(known: Int32Array, slot: number, from: number, to: number) {
    let now = 0;
    for (let at = from; at <= to; at++) now += version[at + 1];
    if (known[slot] === now) return false;
    known[slot] = now;
    return true;
  }

  // depth first from the top, so that a tree has no crossing at all. an edge that goes back comes before what it goes around.
  function start() {
    const seen = new Uint8Array(count);
    const loose = new Uint8Array(count);
    for (const [end] of ends) loose[end] = 1;
    for (const first of grouped(layers, layer).items) {
      if (loose[first]) continue;
      const open = [first];
      while (open.length) {
        const cell = open.pop()!;
        if (seen[cell]) continue;
        seen[cell] = 1;
        if (!loose[cell]) rows[layer[cell]].push(cell);
        for (let i = down.start[cell + 1] - 1; i >= down.start[cell]; i--) open.push(lower[down.items[i]]);
        if (beside[cell]) open.push(...beside[cell]);
      }
    }
  }

  function number(at: number) {
    const row = cells[at];
    let size = 0;
    let changed = false;
    const add = (cell: number) => {
      changed ||= row[size] !== cell;
      row[size] = cell;
      position[cell] = size++;
    };
    for (const cell of rows[at]) {
      const own = beside[cell];
      if (own) for (const end of own) if (side[end] < 0) add(end);
      add(cell);
      if (own) for (let i = own.length - 1; i >= 0; i--) if (side[own[i]] > 0) add(own[i]);
    }
    if (changed) version[at + 1]++;
  }

  // the neighbours of a whole row. going through theirs from left to right leaves nothing to sort.
  function look(at: number, lowerSide: boolean) {
    const other = lowerSide ? at + 1 : at - 1;
    if (!fresh(looked, at * 2 + (lowerSide ? 1 : 0), other, other)) return;
    const { start: from } = lowerSide ? down : up;
    work += cells[at].length;
    const [there, places, ends] = lowerSide ? [up, below, upper] as const : [down, above, lower] as const;
    for (const cell of cells[at]) next[cell] = from[cell];
    const row = cells[other];
    if (row) for (let i = 0; i < row.length; i++)
      for (let n = there.start[row[i]]; n < there.start[row[i] + 1]; n++) places[next[ends[there.items[n]]]++] = i;
  }

  // the mean of all neighbours finds other orders than their median, so both take turns.
  function centre(places: Int32Array, from: number, to: number, mean: boolean) {
    if (mean) {
      let sum = 0;
      for (let i = from; i < to; i++) sum += places[i];
      return sum / (to - from);
    }
    const middle = (from + to) >> 1;
    if ((to - from) % 2) return places[middle];
    if (to - from === 2) return (places[from] + places[from + 1]) / 2;
    const left = places[middle - 1] - places[from];
    const right = places[to - 1] - places[middle];
    return left + right ? (places[middle - 1] * right + places[middle] * left) / (left + right) : (places[middle - 1] + places[middle]) / 2;
  }

  function sort(at: number, downward: boolean, mean: boolean) {
    if (!fresh(sorted, at * 4 + (downward ? 1 : 0) + (mean ? 2 : 0), at - 1, at + 1)) return;
    const row = rows[at];
    const { start: from } = downward ? up : down;
    const places = downward ? above : below;
    look(at, !downward);
    const placed: number[] = [];
    let right = true;
    for (const cell of row) {
      key[cell] = from[cell + 1] > from[cell] ? centre(places, from[cell], from[cell + 1], mean) : -1;
      if (key[cell] < 0) continue;
      right &&= !placed.length || key[placed[placed.length - 1]] <= key[cell];
      placed.push(cell);
    }
    if (!right) {
      placed.sort((a, b) => key[a] - key[b] || position[a] - position[b]);
      for (let i = 0, one = 0; i < row.length; i++) if (key[row[i]] >= 0) row[i] = placed[one++];
    }
    let turned = false;
    for (const cell of row) if (beside[cell]) {
      if (!turned) look(at, true);
      turned = true;
      for (const end of beside[cell]) side[end] = sideOf(end, cell);
    }
    if (!right || turned) number(at);
  }

  function sideOf(end: number, block: number) {
    if (down.start[end] === down.start[end + 1]) return 1;
    const mine = below[down.start[end]];
    let left = 0;
    let right = 0;
    for (let i = down.start[block]; i < down.start[block + 1]; i++) if (below[i] < mine) left++; else right++;
    return left === right ? side[end] : left < right ? -1 : 1;
  }

  // crossings that go away when b moves to the left of a.
  function gain(a: number, b: number, { start: from }: Groups, places: Int32Array) {
    let total = 0;
    let less = from[b];
    let same = less;
    const stop = from[b + 1];
    if (less === stop) return 0;
    for (let i = from[a]; i < from[a + 1]; i++) {
      while (less < stop && places[less] < places[i]) less++;
      while (same < stop && places[same] <= places[i]) same++;
      total += less - from[b] - (stop - same);
    }
    return total;
  }

  function swap() {
    let changed = false;
    for (let at = 0; at < layers; at++) {
      const row = rows[at];
      if (row.length < 2 || !fresh(swapped, at, at - 1, at + 1)) continue;
      look(at, true);
      look(at, false);
      let moved = false;
      for (let i = 1; i < row.length; i++) {
        const [a, b] = [row[i - 1], row[i]];
        let better = gain(a, b, down, below) + gain(a, b, up, above);
        if (beside[a]) for (const end of beside[a]) {
          better += gain(end, b, down, below);
          if (beside[b]) for (const other of beside[b]) better += gain(end, other, down, below);
        }
        if (beside[b]) for (const end of beside[b]) better += gain(a, end, down, below);
        if (better <= 0) continue;
        row[i - 1] = b;
        row[i] = a;
        moved = true;
      }
      if (moved) number(at);
      changed ||= moved;
    }
    return changed;
  }

  function all() {
    let total = 0;
    for (let at = 0; at + 1 < layers; at++) {
      if (fresh(counted, at, at, at + 1)) crossings[at] = crossingsBelow(at);
      total += crossings[at];
    }
    return total;
  }

  function crossingsBelow(at: number) {
    const width = cells[at + 1].length;
    if (width < 2 || cells[at].length < 2) return 0;
    look(at, true);
    tree.fill(0, 0, width + 1);
    let known = 0;
    let total = 0;
    for (const cell of cells[at]) {
      const from = down.start[cell];
      const to = down.start[cell + 1];
      for (let i = from; i < to; i++) {
        let before = 0;
        for (let n = below[i] + 1; n > 0; n -= n & -n) before += tree[n];
        total += known - before;
      }
      for (let i = from; i < to; i++) for (let n = below[i] + 1; n <= width; n += n & -n) tree[n]++;
      known += to - from;
    }
    return total;
  }
}
