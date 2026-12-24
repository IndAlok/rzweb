// which items belong to each number, in their order. those of i are items[start[i]] to items[start[i + 1]].
// items with the number count come last and belong to none.
export interface Groups { start: Int32Array; items: Int32Array }

export function grouped(count: number, by: ArrayLike<number>): Groups {
  const start = new Int32Array(count + 2);
  for (let i = 0; i < by.length; i++) start[by[i] + 1]++;
  for (let i = 0; i <= count; i++) start[i + 1] += start[i];
  const items = new Int32Array(by.length);
  const next = start.slice();
  for (let i = 0; i < by.length; i++) items[next[by[i]]++] = i;
  return { start, items };
}

export interface Part {
  widths: ArrayLike<number>;
  from: ArrayLike<number>;
  to: ArrayLike<number>;
  // the block at the top. without one, blocks that nothing leads to come first.
  entry: number;
  // blocks beyond this width go on in the next layer.
  wide: number;
}

// layers from the longest way that leads to a block. back marks the edges that close a loop.
export function layersOf({ widths, from, to, entry, wide }: Part, gap: number): { layer: Int32Array; back: Uint8Array } {
  const count = widths.length;
  const out = grouped(count, from);
  const into = new Int32Array(count);
  for (let i = 0; i < to.length; i++) if (to[i] !== from[i]) into[to[i]]++;

  // depth first. an edge to a block that is still open goes back.
  const back = new Uint8Array(from.length);
  const state = new Uint8Array(count);
  const next = out.start.slice(0, count);
  const done: number[] = [];
  const fromEntry = new Uint8Array(count);
  const visit = (first: number) => {
    if (state[first]) return;
    const open = [first];
    state[first] = 1;
    while (open.length) {
      const block = open[open.length - 1];
      if (next[block] === out.start[block + 1]) {
        state[block] = 2;
        done.push(open.pop()!);
        continue;
      }
      const edge = out.items[next[block]++];
      const target = to[edge];
      if (state[target] === 1) back[edge] = 1;
      else if (!state[target]) {
        state[target] = 1;
        open.push(target);
      }
    }
  };
  if (entry >= 0) {
    visit(entry);
    for (const block of done) fromEntry[block] = 1;
  }
  for (let i = 0; i < count; i++) if (!into[i]) visit(i);
  for (let i = 0; i < count; i++) visit(i);

  const layer = new Int32Array(count);
  const heads = new Int32Array(count);
  const tails = new Int32Array(count);
  const order = done.reverse();
  for (const block of order) {
    for (let i = out.start[block]; i < out.start[block + 1]; i++) {
      const edge = out.items[i];
      if (back[edge]) continue;
      layer[to[edge]] = Math.max(layer[to[edge]], layer[block] + 1);
      heads[to[edge]]++;
      tails[block]++;
    }
  }
  // what the entry does not reach moves down to what it leads to.
  for (let at = count - 1; at >= 0; at--) {
    const block = order[at];
    if (fromEntry[block] || !tails[block] || tails[block] < heads[block]) continue;
    let lowest = Infinity;
    for (let i = out.start[block]; i < out.start[block + 1]; i++)
      if (!back[out.items[i]]) lowest = Math.min(lowest, layer[to[out.items[i]]]);
    layer[block] = lowest - 1;
  }

  wrap();
  return { layer, back };

  function wrap() {
    // the blocks that move are those that the fewest layers follow, and of these the ones with the most neighbours of one source.
    const depth = new Int32Array(count);
    const crowd = new Int32Array(count);
    for (let at = count - 1; at >= 0; at--) {
      const block = order[at];
      for (let i = out.start[block]; i < out.start[block + 1]; i++) {
        const target = to[out.items[i]];
        if (back[out.items[i]]) continue;
        depth[block] = Math.max(depth[block], depth[target] + 1);
        crowd[target] = Math.max(crowd[target], tails[block]);
      }
    }
    const rows: number[][] = [];
    const place = (block: number, at: number) => {
      layer[block] = at;
      (rows[at] ??= []).push(block);
    };
    const push = (block: number, at: number) => {
      const moved: [number, number][] = [[block, at]];
      for (let one = moved.pop(); one; one = moved.pop()) {
        if (one[1] <= layer[one[0]]) continue;
        place(...one);
        for (let i = out.start[one[0]]; i < out.start[one[0] + 1]; i++)
          if (!back[out.items[i]]) moved.push([to[out.items[i]], one[1] + 1]);
      }
    };
    for (let i = 0; i < count; i++) place(i, layer[i]);
    for (let at = 0; at < rows.length; at++) {
      const row = (rows[at] ?? []).filter(block => layer[block] === at);
      let width = 0;
      for (const block of row) width += widths[block] + gap;
      if (width <= wide || row.length < 2) continue;
      row.sort((a, b) => depth[b] - depth[a] || crowd[a] - crowd[b] || a - b);
      width = 0;
      for (const [i, block] of row.entries()) {
        width += widths[block] + gap;
        if (i && width > wide) push(block, at + 1);
      }
    }
  }
}
