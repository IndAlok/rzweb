import { grouped } from './layers';

export interface Rows {
  // the cells of every layer from left to right.
  rows: readonly (readonly number[])[];
  upper: ArrayLike<number>;
  lower: ArrayLike<number>;
  // how much room a cell takes to each side, its gap included.
  halves: ArrayLike<number>;
  // cells from here on are places where a long edge passes.
  passes: number;
}

const ROUNDS = 5;

// neighbours in the next or the last layer, from left to right.
function neighbours(count: number, rows: Rows['rows'], own: ArrayLike<number>, other: ArrayLike<number>) {
  const { start } = grouped(count, own);
  const theirs = grouped(count, other);
  const links = new Int32Array(own.length);
  const next = start.slice();
  for (const row of rows) for (const cell of row)
    for (let i = theirs.start[cell]; i < theirs.start[cell + 1]; i++) links[next[own[theirs.items[i]]]++] = theirs.items[i];
  return { start, links };
}

// the middle of every cell. four pictures lean to one side each, their mean is even.
// after brandes and köpf, fast and simple horizontal coordinate assignment.
export function columnsOf({ rows, upper, lower, halves, passes }: Rows): Float64Array {
  const count = halves.length;
  const place = new Int32Array(count);
  const at = new Int32Array(count);
  rows.forEach((row, n) => row.forEach((cell, i) => { place[cell] = i; at[cell] = n; }));
  const above = neighbours(count, rows, lower, upper);
  const below = neighbours(count, rows, upper, lower);

  // a long edge stays straight, so what crosses it has to give way.
  const yields = new Uint8Array(upper.length);
  for (let at = 1; at < rows.length; at++) {
    const row = rows[at];
    let left = 0;
    let done = 0;
    for (let i = 0; i < row.length; i++) {
      let straight = -1;
      if (row[i] >= passes) for (let n = above.start[row[i]]; n < above.start[row[i] + 1]; n++)
        if (upper[above.links[n]] >= passes) straight = place[upper[above.links[n]]];
      if (straight < 0 && i < row.length - 1) continue;
      const right = straight < 0 ? rows[at - 1].length : straight;
      for (; done <= i; done++) for (let n = above.start[row[done]]; n < above.start[row[done] + 1]; n++) {
        const there = place[upper[above.links[n]]];
        if (there < left || there > right) yields[above.links[n]] = 1;
      }
      left = right;
    }
  }

  const pictures = [false, true].flatMap(upward => [false, true].map(mirrored => lean(upward, mirrored)));
  const ends = pictures.map(xs => {
    let low = Infinity;
    let high = -Infinity;
    for (let i = 0; i < count; i++) {
      low = Math.min(low, xs[i] - halves[i]);
      high = Math.max(high, xs[i] + halves[i]);
    }
    return { low, high };
  });
  const slim = ends.reduce((a, b) => b.high - b.low < a.high - a.low ? b : a);
  pictures.forEach((xs, i) => {
    const by = i % 2 ? slim.high - ends[i].high : slim.low - ends[i].low;
    for (let cell = 0; cell < count; cell++) xs[cell] += by;
  });
  const middle = new Float64Array(count);
  const [a, b, c, d] = pictures;
  for (let cell = 0; cell < count; cell++) {
    const low = Math.min(a[cell], b[cell], c[cell], d[cell]);
    const high = Math.max(a[cell], b[cell], c[cell], d[cell]);
    middle[cell] = Math.round((a[cell] + b[cell] + c[cell] + d[cell] - low - high) / 2);
  }
  const column = new Int32Array(count);
  // where the links of each column lead that are not straight.
  const wants = new Float64Array(upper.length * 2);
  for (let round = 0; round < ROUNDS && pull(round % 2 === 0); round++);
  return middle;

  // cells above each other hold together. each such column moves to the middle of what it is linked to, as far as there is room.
  function pull(rightFirst: boolean) {
    for (let i = 0; i < count; i++) column[i] = i;
    const find = (cell: number) => {
      while (column[cell] !== cell) cell = column[cell] = column[column[cell]];
      return cell;
    };
    for (let i = 0; i < upper.length; i++) if (middle[upper[i]] === middle[lower[i]]) column[find(lower[i])] = find(upper[i]);
    for (let i = 0; i < count; i++) column[i] = find(i);
    const cells = grouped(count, column);
    const first = new Int32Array(count + 1);
    for (let i = 0; i < upper.length; i++) if (middle[upper[i]] !== middle[lower[i]]) {
      first[column[upper[i]]]++;
      first[column[lower[i]]]++;
    }
    for (let i = 0; i < count; i++) first[i + 1] += first[i];
    for (let i = 0; i < upper.length; i++) {
      const by = middle[lower[i]] - middle[upper[i]];
      if (!by) continue;
      wants[--first[column[upper[i]]]] = by;
      wants[--first[column[lower[i]]]] = -by;
    }
    const moves: number[] = [];
    const by = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const size = first[i + 1] - first[i];
      if (!size) continue;
      if (size > 1) wants.subarray(first[i], first[i + 1]).sort();
      const least = wants[first[i] + ((size - 1) >> 1)];
      const most = wants[first[i] + (size >> 1)];
      if (least > 0 || most < 0) by[i] = least > 0 ? least : most;
      if (by[i]) moves.push(i);
    }
    let moved = false;
    for (const sign of rightFirst ? [1, -1] : [-1, 1]) {
      const order = moves.filter(one => by[one] * sign > 0).sort((a, b) => (middle[b] - middle[a]) * sign || a - b);
      for (const one of order) {
        let room = Math.abs(by[one]);
        for (let i = cells.start[one]; i < cells.start[one + 1] && room > 0; i++) {
          const cell = cells.items[i];
          const beside = rows[at[cell]][place[cell] + sign];
          if (beside !== undefined) room = Math.min(room, (middle[beside] - middle[cell]) * sign - halves[cell] - halves[beside]);
        }
        if (room <= 0) continue;
        moved = true;
        for (let i = cells.start[one]; i < cells.start[one + 1]; i++) middle[cells.items[i]] += room * sign;
      }
    }
    return moved;
  }

  function lean(upward: boolean, mirrored: boolean): Float64Array {
    const { start, links } = upward ? below : above;
    const other = upward ? lower : upper;
    const root = new Int32Array(count);
    for (let i = 0; i < count; i++) root[i] = i;
    const line = root.slice();
    for (let n = 0; n < rows.length; n++) {
      const at = upward ? rows.length - 1 - n : n;
      const row = rows[at];
      const beside = rows[upward ? at + 1 : at - 1]?.length ?? 0;
      let last = -1;
      for (let i = 0; i < row.length; i++) {
        const cell = row[mirrored ? row.length - 1 - i : i];
        const size = start[cell + 1] - start[cell];
        if (!size) continue;
        let first = (size - 1) >> 1;
        let final = size >> 1;
        // edges that join a long one do not pull it aside.
        if (cell >= passes) for (let m = 0; m < size; m++)
          if (other[links[start[cell] + (mirrored ? size - 1 - m : m)]] >= passes) first = final = m;
        for (let m = first; m <= final && line[cell] === cell; m++) {
          const link = links[start[cell] + (mirrored ? size - 1 - m : m)];
          const there = other[link];
          const spot = mirrored ? beside - 1 - place[there] : place[there];
          if (yields[link] || spot <= last) continue;
          line[there] = cell;
          line[cell] = root[cell] = root[there];
          last = spot;
        }
      }
    }

    // every line is one piece. it stands right of its neighbours, as near as they allow.
    const pairs = count - rows.length;
    const lefts = new Int32Array(pairs);
    const rights = new Int32Array(pairs);
    const rooms = new Float64Array(pairs);
    const waits = new Int32Array(count);
    let pair = 0;
    for (const row of rows) for (let i = 1; i < row.length; i++) {
      const left = row[mirrored ? row.length - i : i - 1];
      const right = row[mirrored ? row.length - 1 - i : i];
      lefts[pair] = root[left];
      rights[pair] = root[right];
      rooms[pair++] = halves[left] + halves[right];
      waits[root[right]]++;
    }
    const { start: starts, items: after } = grouped(count, lefts);
    const xs = new Float64Array(count);
    const order = new Int32Array(count);
    let known = 0;
    for (let cell = 0; cell < count; cell++) if (root[cell] === cell && !waits[cell]) order[known++] = cell;
    for (let i = 0; i < known; i++) for (let n = starts[order[i]]; n < starts[order[i] + 1]; n++) {
      const right = rights[after[n]];
      xs[right] = Math.max(xs[right], xs[order[i]] + rooms[after[n]]);
      if (!--waits[right]) order[known++] = right;
    }
    for (let i = known - 1; i >= 0; i--) {
      let most = Infinity;
      for (let n = starts[order[i]]; n < starts[order[i] + 1]; n++) most = Math.min(most, xs[rights[after[n]]] - rooms[after[n]]);
      if (most < Infinity) xs[order[i]] = most;
    }
    return root.reduce((all, line, cell) => { all[cell] = mirrored ? -xs[line] : xs[line]; return all; }, new Float64Array(count));
  }
}
