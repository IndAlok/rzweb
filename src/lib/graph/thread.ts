import { grouped } from './layers';

// a long edge: its places from the top layer to the bottom one, and the block it starts beside when it goes back.
export interface Line { cells: readonly number[]; beside: number }

// links that are looked at before the rest stays where it is. the same graph always gets the same picture.
const WORK = 1e6;
const NEVER = 1e9;

// takes one long edge after the other out and puts it back where it crosses the fewest others, all layers at once.
export function threadLines(rows: number[][], lines: readonly Line[], upper: ArrayLike<number>, lower: ArrayLike<number>, count: number): void {
  const down = grouped(count, upper);
  const up = grouped(count, lower);
  const position = new Int32Array(count);
  const layer = new Int32Array(count);
  let widest = 1;
  const number = (row: number[]) => { for (let i = 0; i < row.length; i++) position[row[i]] = i; };
  rows.forEach((row, at) => {
    number(row);
    widest = Math.max(widest, row.length + 1);
    for (const cell of row) layer[cell] = at;
  });

  // the links between two layers without those of the line, from left to right below.
  const high = new Int32Array(upper.length);
  const low = new Int32Array(upper.length);
  let links = 0;
  // the least crossings that lead to each gap of the last layer, and of this one.
  let costs = new Int32Array(widest);
  let next = new Int32Array(widest);
  const steps = new Int32Array(widest + 1);
  // a tree over the gaps of a layer. their costs are the sums of the steps from a gap on to the right.
  let leaves = 1;
  while (leaves < widest) leaves *= 2;
  const sum = new Int32Array(leaves * 2);
  const least = new Int32Array(leaves * 2);
  let choices = new Int32Array(1024);

  let work = 0;
  for (let round = 0, better = true; better && round < 3; round++) {
    better = false;
    for (const line of lines) if (line.cells.length && work < WORK && put(line)) better = true;
  }

  // adds what crosses a link from each gap to the cell at this place of the other layer.
  function toward(ends: Int32Array, there: Int32Array, place: number, gaps: number, into: Int32Array, mine: number) {
    steps.fill(0, 0, gaps + 1);
    for (let i = 0; i < links; i++) {
      const by = Math.sign(ends[i] - place);
      steps[there[i] + 1] += by;
      if (by < 0) steps[0]++;
    }
    for (let gap = 0, crossed = 0; gap < gaps; gap++) into[gap] += crossed += steps[gap];
    return into[mine];
  }

  // the cheapest way from the gaps of a layer to each gap of the next one. a step to the right takes the links of one cell to the other side.
  function cross(from: number, to: number, chosen: number) {
    let size = 1;
    while (size < from) size *= 2;
    steps.fill(0, 0, from + 1);
    for (let i = 0; i < links; i++) steps[high[i] + 1]++;
    for (let gap = 0, left = 0; gap < from; gap++) costs[gap] += left += steps[gap];
    for (let gap = 0; gap < size; gap++) {
      sum[size + gap] = gap < from ? costs[gap] - (gap + 1 < from ? costs[gap + 1] : 0) : 0;
      least[size + gap] = gap < from ? sum[size + gap] : NEVER * 2;
    }
    const join = (node: number) => { least[node] = Math.min(least[node * 2 + 1], sum[node * 2 + 1] + least[node * 2]); };
    for (let node = size - 1; node; node--) {
      sum[node] = sum[node * 2] + sum[node * 2 + 1];
      join(node);
    }
    for (let gap = 0, i = 0; gap < to; gap++) {
      let node = 1;
      while (node < size) node = node * 2 + (sum[node * 2 + 1] + least[node * 2] <= least[node * 2 + 1] ? 0 : 1);
      choices[chosen + gap] = node - size;
      next[gap] = least[1] - i;
      for (; i < links && low[i] === gap; i++) {
        node = size + high[i];
        sum[node] += 2;
        least[node] += 2;
        while (node > 1) {
          node >>= 1;
          sum[node] += 2;
          join(node);
        }
      }
    }
  }

  function put({ cells, beside }: Line) {
    const first = layer[cells[0]];
    // where the choices of each layer start.
    const from: number[] = [];
    let used = 0;
    let now = 0;
    for (let at = first - 1; ; at++) {
      const own = cells[at - first] ?? -1;
      const under = cells[at + 1 - first] ?? -1;
      const mine = own < 0 ? NEVER : position[own];
      const place = under < 0 ? NEVER : position[under];
      const above = own < 0 ? 0 : rows[at].length;
      const below = rows[at + 1] ?? [];
      const wide = below.length;
      links = 0;
      for (const cell of below) if (cell !== under) for (let n = up.start[cell]; n < up.start[cell + 1]; n++) {
        const other = position[upper[up.items[n]]];
        if (other === mine) continue;
        high[links] = other > mine ? other - 1 : other;
        low[links++] = position[cell] > place ? position[cell] - 1 : position[cell];
      }
      work += links + wide;

      if (own >= 0) for (let n = down.start[own]; n < down.start[own + 1]; n++) {
        const other = lower[down.items[n]];
        if (other === under) continue;
        now -= costs[mine];
        now += toward(low, high, position[other] > place ? position[other] - 1 : position[other], above, costs, mine);
      }
      if (under < 0) {
        let gap = 0;
        for (let g = 1; g < above; g++) if (costs[g] < costs[gap]) gap = g;
        if (costs[gap] >= now) return false;
        for (let i = cells.length - 1; i >= 0; i--) {
          const row = rows[first + i];
          row.splice(position[cells[i]], 1);
          row.splice(gap, 0, cells[i]);
          number(row);
          if (i) gap = choices[from[i - 1] + gap];
        }
        return true;
      }

      if (own >= 0) {
        for (let i = 0; i < links; i++) if (high[i] < mine !== low[i] < place) now++;
        if (choices.length < used + wide) {
          const more = new Int32Array((used + wide) * 2);
          more.set(choices);
          choices = more;
        }
        cross(above, wide, used);
        from.push(used);
        used += wide;
      } else if (beside >= 0) {
        const gap = position[beside] - (position[beside] > place ? 1 : 0);
        next.fill(NEVER, 0, wide);
        next[gap] = next[gap + 1] = 0;
      } else next.fill(0, 0, wide);
      for (let n = up.start[under]; n < up.start[under + 1]; n++) {
        const other = upper[up.items[n]];
        if (other === own) continue;
        now -= next[place];
        now += toward(high, low, position[other] > mine ? position[other] - 1 : position[other], wide, next, place);
      }
      [costs, next] = [next, costs];
    }
  }
}
