// the lines of an edge, or of edges that share an end, between two layers: where they come in at the top and at the bottom.
export interface Net { tops: number[]; bottoms: number[] }

const NEAR = 6;
// two lines on top of each other are worse than many crossings.
const COVERED = 1000;

function within(sorted: readonly number[], from: number, to: number) {
  const first = (value: number) => {
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (sorted[middle] < value) low = middle + 1; else high = middle;
    }
    return low;
  };
  return first(to + 0.5) - first(from);
}

// the lane of the horizontal part of each net, from the top. -1 for one that goes straight down.
export function lanesOf(nets: readonly Net[]): { lane: Int32Array; count: number } {
  const lane = new Int32Array(nets.length).fill(-1);
  const bent: { net: number; tops: number[]; bottoms: number[]; from: number; to: number; before: [number, number][]; after: [number, number][]; pull: number; waits: number }[] = [];
  nets.forEach(({ tops, bottoms }, net) => {
    const from = Math.min(...tops, ...bottoms);
    const to = Math.max(...tops, ...bottoms);
    if (from === to && tops.length && bottoms.length) return;
    bent.push({ net, tops: [...tops].sort((a, b) => a - b), bottoms: [...bottoms].sort((a, b) => a - b), from, to, before: [], after: [], pull: 0, waits: 0 });
  });
  bent.sort((a, b) => a.from - b.from || a.to - b.to || a.net - b.net);

  const cost = (upper: typeof bent[0], under: typeof bent[0]) => {
    let total = within(upper.bottoms, under.from, under.to) + within(under.tops, upper.from, upper.to);
    for (const x of upper.bottoms.length < under.tops.length ? upper.bottoms : under.tops)
      total += COVERED * within(upper.bottoms.length < under.tops.length ? under.tops : upper.bottoms, x - NEAR / 2, x + NEAR / 2);
    return total;
  };
  for (let i = 0; i < bent.length; i++) for (let j = i + 1; j < bent.length && bent[j].from <= bent[i].to + NEAR; j++) {
    const gain = cost(bent[j], bent[i]) - cost(bent[i], bent[j]);
    if (!gain) continue;
    const [upper, under] = gain > 0 ? [i, j] : [j, i];
    bent[upper].after.push([under, Math.abs(gain)]);
    bent[under].before.push([upper, Math.abs(gain)]);
    bent[upper].pull += Math.abs(gain);
    bent[under].pull -= Math.abs(gain);
    bent[under].waits++;
  }

  // what nothing has to be above comes first. in a circle, the one that would lose most.
  const order: number[] = [];
  const placed = new Uint8Array(bent.length);
  while (order.length < bent.length) {
    let next = -1;
    for (let i = 0; i < bent.length; i++) {
      if (placed[i]) continue;
      if (!bent[i].waits) { next = i; break; }
      if (next < 0 || bent[i].pull > bent[next].pull) next = i;
    }
    placed[next] = 1;
    order.push(next);
    for (const [under, gain] of bent[next].after) {
      bent[under].waits--;
      bent[under].pull += gain;
    }
    for (const [upper, gain] of bent[next].before) bent[upper].pull -= gain;
  }

  let count = 0;
  order.forEach((one, i) => {
    let at = 0;
    for (let n = 0; n < i; n++) {
      const other = bent[order[n]];
      if (other.from <= bent[one].to + NEAR && bent[one].from <= other.to + NEAR) at = Math.max(at, lane[other.net] + 1);
    }
    lane[bent[one].net] = at;
    count = Math.max(count, at + 1);
  });
  return { lane, count };
}
