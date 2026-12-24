import { blockBox, type Picture, type Spot } from './picture';

const isCode = (picture: Picture, { block, row }: Spot) => !!picture.blocks[block].rows[row]?.line;

// the first or the last instruction of a block, or its head when it has none.
export function endOf(picture: Picture, block: number, last: boolean): Spot {
  const rows = picture.blocks[block].rows.map((_, row) => row).filter(row => isCode(picture, { block, row }));
  return { block, row: rows[last ? rows.length - 1 : 0] ?? -1 };
}

// the blocks at the other end of the edges of a block, the ones below or above it first.
function linked({ links, places }: Picture, block: number, down: boolean): number[] {
  const found: number[] = [];
  for (let i = 0; i < links.length; i += 3) if (links[i + (down ? 0 : 1)] === block && links[i] !== links[i + 1]) found.push(links[i + (down ? 1 : 0)]);
  const behind = (other: number) => Number(down ? places[other * 2 + 1] <= places[block * 2 + 1] : places[other * 2 + 1] >= places[block * 2 + 1]);
  return [...new Set(found)].sort((a, b) => behind(a) - behind(b));
}

// the nearest block at this side. one at the same height counts as nearer.
function beside(picture: Picture, block: number, sign: 1 | -1): number | undefined {
  const own = blockBox(picture, block);
  let best: number | undefined;
  let least = Infinity;
  for (let other = 0; other < picture.blocks.length; other++) {
    const box = blockBox(picture, other);
    const across = sign > 0 ? box.left - own.right : own.left - box.right;
    if (other === block || across < 0) continue;
    const apart = Math.max(0, box.top - own.bottom, own.top - box.bottom);
    if (across + apart * 4 < least) [best, least] = [other, across + apart * 4];
  }
  return best;
}

// where a key leads: through the instructions of a block, and from its ends along the edges. undefined for a key that does not move.
export function moved(picture: Picture, spot: Spot, key: string): Spot | undefined {
  const { block, row } = spot;
  const { rows } = picture.blocks[block];
  const go = (next: number | undefined, last = false) => next === undefined ? spot : endOf(picture, next, last);
  const along = (down: boolean) => linked(picture, block, down)[0];
  switch (key) {
    case 'ArrowDown':
      for (let next = row + 1; next < rows.length; next++) if (isCode(picture, { block, row: next })) return { block, row: next };
      return go(along(true));
    case 'ArrowUp':
      for (let next = row - 1; next >= 0; next--) if (isCode(picture, { block, row: next })) return { block, row: next };
      return go(along(false), true);
    case 'PageDown': return go(along(true));
    case 'PageUp': return go(along(false));
    case 'ArrowLeft': return go(beside(picture, block, -1));
    case 'ArrowRight': return go(beside(picture, block, 1));
    case 'Home': return go(picture.entry ?? 0);
    case 'End': return go(picture.blocks.reduce((low, _, other) => blockBox(picture, other).bottom > blockBox(picture, low).bottom ? other : low, 0), true);
  }
}
