import type { Address } from '@/lib/rizin/analysisModel';
import { tinted } from '@/lib/rizin/listing';
import { cutText, placesOf } from '@/lib/visibleText';
import type { Look } from './look';
import { ABOVE_ROWS, NOT_TAKEN, PAD, type Picture, type Spot } from './picture';
import type { Size, View } from './viewport';

export interface Scene {
  // without one there is only the ground.
  picture: Picture | null;
  look: Look;
  view: View;
  room: Size;
  // device pixels in one of the page.
  ratio: number;
  spot: Spot | null;
  // whether the keyboard moves the cursor.
  focused: boolean;
  // the colours of highlighted instructions.
  tints?: ReadonlyMap<Address, string>;
}

// smaller letters cannot be read, so a block becomes an area.
const READABLE = 5.5;
// the name on an area keeps its size.
const NAME = 11;
// from here on a graph is more lines than blocks.
const DISTANT = 0.12;
const GRID = 20;
// a dash and the gap behind it.
const DASH = 5;
const GAP = 3;

export const isReadable = (picture: Picture, zoom: number) => picture.metrics.size * zoom >= READABLE;

const patterns = new Map<string, CanvasPattern>();

// a small picture that repeats. the same few are used in every frame.
function pattern(context: CanvasRenderingContext2D, key: string, width: number, height: number, draw: (tile: CanvasRenderingContext2D) => void) {
  const name = [key, width, height].join();
  let made = patterns.get(name);
  if (!made) {
    const tile = Object.assign(document.createElement('canvas'), { width, height });
    draw(tile.getContext('2d')!);
    if (patterns.size > 40) patterns.clear();
    patterns.set(name, made = context.createPattern(tile, 'repeat')!);
  }
  return made;
}

export function paint(context: CanvasRenderingContext2D, scene: Scene) {
  const { picture, look, view, room, ratio, spot, focused, tints } = scene;
  const [width, height] = [Math.round(room.width * ratio), Math.round(room.height * ratio)];
  const [left, top, scale] = [Math.round(view.x * ratio), Math.round(view.y * ratio), view.zoom * ratio];
  let filled = '';
  const fill = (color: string) => { if (color !== filled) context.fillStyle = filled = color; };

  context.setTransform(1, 0, 0, 1, 0, 0);
  fill(look.sheet);
  context.fillRect(0, 0, width, height);
  let step = GRID * scale;
  while (step < 14 * ratio) step *= 2;
  step = Math.round(step);
  const dot = Math.max(1, Math.round(ratio));
  context.save();
  context.translate(left % step, top % step);
  context.fillStyle = pattern(context, 'dots' + look.rule, step, step, tile => { tile.fillStyle = look.rule; tile.fillRect(0, 0, dot, dot); });
  context.fillRect(-step, -step, width + 2 * step, height + 2 * step);
  context.restore();
  if (!picture) return;

  const { blocks, places, sizes, lines, tips, links, starts, corners, metrics, entry } = picture;
  const readable = isReadable(picture, view.zoom);
  const thin = Math.max(1, Math.round(ratio * 1.2));
  const period = Math.round((DASH + GAP) * ratio);
  const dashes = view.zoom > 0.3;
  const colors = view.zoom < DISTANT ? look.distant : look.edges;
  const line = (x1: number, y1: number, x2: number, y2: number, kind: number, thick: number) => {
    const [a, b] = [left + x1 * scale, top + y1 * scale];
    const [c, d] = [left + x2 * scale, top + y2 * scale];
    if (c < 0 || a > width || d < 0 || b > height) return;
    const upright = x1 === x2;
    const across = Math.round(upright ? a : b) - (thick >> 1);
    const from = Math.max(-period, Math.round(upright ? b : a) - (thick >> 1));
    const size = Math.min((upright ? height : width) + period, Math.round(upright ? d : c) + thick - (thick >> 1)) - from;
    if (kind !== NOT_TAKEN || !dashes) {
      fill(colors[kind]);
      context.fillRect(upright ? across : from, upright ? from : across, upright ? thick : size, upright ? size : thick);
      return;
    }
    // the dashes of all lines start at the same places, so that lines on top of each other look like one.
    const shift = (upright ? top : left) % period;
    context.save();
    context.translate(upright ? 0 : shift, upright ? shift : 0);
    context.fillStyle = pattern(context, (upright ? 'down' : 'across') + colors[kind], upright ? 1 : period, upright ? period : 1, tile => {
      tile.fillStyle = colors[kind];
      tile.fillRect(0, 0, Math.round(DASH * ratio), Math.round(DASH * ratio));
    });
    context.fillRect(upright ? across : from - shift, upright ? from - shift : across, upright ? thick : size, upright ? size : thick);
    context.restore();
  };
  for (let i = 0; i < lines.length; i += 5) line(lines[i], lines[i + 1], lines[i + 2], lines[i + 3], lines[i + 4], thin);
  // the edges of the current block stand out.
  if (spot) for (let edge = 0; edge < starts.length - 1; edge++) {
    if (links[edge * 3] !== spot.block && links[edge * 3 + 1] !== spot.block) continue;
    for (let i = starts[edge] + 1; i < starts[edge + 1]; i++) {
      const [x1, y1, x2, y2] = corners.subarray(i * 2 - 2, i * 2 + 2);
      line(Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2), links[edge * 3 + 2], thin * 2);
    }
  }
  if (view.zoom > 0.15) {
    const size = ratio * Math.max(0.5, Math.min(1.25, view.zoom));
    for (let i = 0; i < tips.length; i += 3) {
      const [x, y] = [Math.round(left + tips[i] * scale) + thin / 2 - (thin >> 1), Math.round(top + tips[i + 1] * scale)];
      if (x < -8 * size || x > width + 8 * size || y < 0 || y > height + 8 * size) continue;
      fill(colors[tips[i + 2]]);
      context.beginPath();
      context.moveTo(x - 4 * size, y - 6 * size);
      context.lineTo(x + 4 * size, y - 6 * size);
      context.lineTo(x, y);
      context.fill();
    }
  }

  const base = Math.round(metrics.row / 2 + metrics.size * 0.35);
  if (readable) context.font = metrics.font;
  else context.font = metrics.font.replace(/^[\d.]+px/, NAME * ratio + 'px');
  const nameWidth = metrics.character / metrics.size * NAME * ratio;
  for (let i = 0; i < blocks.length; i++) {
    const x = left + places[i * 2] * scale;
    const y = top + places[i * 2 + 1] * scale;
    if (x > width || y > height || x + sizes[i * 2] * scale < 0 || y + sizes[i * 2 + 1] * scale < 0) continue;
    const { address, name, hue, rows, node } = blocks[i];
    const [px, py] = [Math.round(x), Math.round(y)];
    const [w, h] = [Math.max(1, Math.round(x + sizes[i * 2] * scale) - px), Math.max(1, Math.round(y + sizes[i * 2 + 1] * scale) - py)];
    const current = spot?.block === i;
    if (!readable) {
      fill(current ? look.ink : node.highlight ? tinted(look.chrome, node.highlight) : look.areas[hue ?? 'plain']);
      context.fillRect(px, py, w, h);
      const text = name || address;
      const letters = Math.floor((w - 8 * ratio) / nameWidth);
      if (h < (NAME + 4) * ratio || letters < Math.min(text.length, 4)) continue;
      fill(current ? look.sheet : look.ink);
      context.fillText(cutText(text, letters), px + 4 * ratio, py + Math.min(h - 4 * ratio, (NAME + 3) * ratio));
      continue;
    }

    // a graph of calls has nothing but names, and the current one is the cursor.
    const whole = current && !rows.length && !address;
    fill(current ? look.ink : look.border);
    context.fillRect(px, py, w, h);
    fill(whole && focused ? look.ink : look.chrome);
    const border = current ? dot * 2 : dot;
    context.fillRect(px + border, py + border, w - 2 * border, h - 2 * border);
    const headHeight = Math.round(metrics.head * scale);
    if (current && address) {
      fill(look.ink);
      context.fillRect(px, py, w, headHeight);
    } else if (rows.length) {
      fill(look.rule);
      context.fillRect(px + border, py + headHeight, w - 2 * border, dot);
    }
    context.setTransform(scale, 0, 0, scale, px, py);
    const inner = sizes[i * 2];
    if (address) {
      fill(current ? look.sheet : look.text['ink-3']);
      context.fillText(address, PAD, base + 1);
    }
    if (name) {
      fill(whole ? focused ? look.sheet : look.ink : current ? look.sheet : address ? i === entry ? look.ink : look.text['ink-2'] : look.text[hue ?? 'ink-2']);
      context.fillText(name, address ? inner - PAD - placesOf(name) * metrics.character : PAD, base + (address ? 1 : 2));
    }
    const start = metrics.head + 1 + ABOVE_ROWS;
    const first = Math.max(0, Math.floor((-py / scale - start) / metrics.row));
    const last = Math.min(rows.length, Math.ceil(((height - py) / scale - start) / metrics.row));
    for (let row = first; row < last; row++) {
      const cursor = current && spot!.row === row;
      const y = start + row * metrics.row;
      const { line } = rows[row];
      const tint = line && tints?.get(line.offset);
      if (tint) {
        fill(tinted(look.chrome, tint));
        context.fillRect(2, y, inner - 4, metrics.row);
      }
      if (cursor) {
        fill(look.ink);
        context.fillRect(2, y, inner - 4, metrics.row);
        if (!focused) {
          fill(tint ? tinted(look.chrome, tint) : look.chrome);
          const hair = dot / scale;
          context.fillRect(2 + hair, y + hair, inner - 4 - 2 * hair, metrics.row - 2 * hair);
        }
      }
      for (const { at: column, text, hue: color } of rows[row].runs()) {
        fill(cursor && focused ? look.sheet : color ? look.text[color] : look.ink);
        context.fillText(text, PAD + column * metrics.character, y + base);
      }
    }
    context.setTransform(1, 0, 0, 1, 0, 0);
  }
}
