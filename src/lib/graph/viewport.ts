// x and y are where the corner of the picture stands on the screen.
export interface View { x: number; y: number; zoom: number }
export interface Size { width: number; height: number }
// the tools stand in the upper right corner, or in the lower one.
export interface Room extends Size { corner: boolean }
export interface Box { left: number; top: number; right: number; bottom: number }

export const MOST_ZOOM = 4;
const MARGIN = 28;
// what the tools take of their corner, the gaps included.
const TOOLS = { width: 250, height: 58 };
// so much of the picture stays on screen, or a drag could lose it.
const KEPT = 60;
// from here on a picture shows its whole text at once, and not a part of it at full size.
const SMALLEST_TEXT = 0.7;

// all of it, clear of the tools.
export function fitView(picture: Size, room: Room): View {
  const [width, height] = [Math.max(1, picture.width), Math.max(1, picture.height)];
  const across = Math.min(1, Math.max(1, room.width - 2 * MARGIN) / width);
  const zoom = Math.min(across, Math.max(1, room.height - MARGIN - TOOLS.height) / height);
  const x = Math.round((room.width - picture.width * zoom) / 2);
  return { zoom, x, y: topFor(x + picture.width * zoom, room) };
}
const topFor = (right: number, { width, corner }: Room) => corner && right > width - TOOLS.width ? TOOLS.height : MARGIN;

// all of a small picture, or a block at full size with what follows it.
export function firstView(picture: Size, room: Room, block: Box): View {
  const all = fitView(picture, room);
  if (all.zoom >= SMALLEST_TEXT) return all;
  const x = Math.round(Math.max(MARGIN - block.left, room.width / 2 - (block.left + block.right) / 2));
  return held({ zoom: 1, x, y: topFor(x + block.right, room) - block.top }, picture, room);
}

export function held({ x, y, zoom }: View, picture: Size, room: Size): View {
  const within = (at: number, size: number, space: number) => Math.min(space - Math.min(KEPT, size), Math.max(Math.min(KEPT, size) - size, at));
  return { zoom, x: within(x, picture.width * zoom, room.width), y: within(y, picture.height * zoom, room.height) };
}

// the point below the pointer stays where it is.
export function zoomAt(view: View, by: number, x: number, y: number, picture: Size, room: Size): View {
  const least = Math.min(0.25, fitView(picture, { ...room, corner: false }).zoom) / 2;
  const zoom = Math.min(MOST_ZOOM, Math.max(least, view.zoom * by));
  const change = zoom / view.zoom;
  return held({ zoom, x: x - (x - view.x) * change, y: y - (y - view.y) * change }, picture, room);
}

// where a view stood, and the pane that it stood in.
export interface Place extends View { room: Room }

const alike = (a: View, b: View) => a.x === b.x && a.y === b.y && a.zoom === b.zoom;
export const sameRoom = (a: Room, b: Room) => a.width === b.width && a.height === b.height && a.corner === b.corner;

// in another pane a view that nobody moved is made again, the first one before the whole graph, or a smaller pane would show a graph that nobody can read. of any other the middle stays in the middle.
export function placed({ room: old, ...view }: Place, picture: Size, room: Room, block: Box): View {
  if (sameRoom(old, room)) return view;
  for (const made of [firstView, fitView]) if (alike(view, made(picture, old, block))) return made(picture, room, block);
  return held({ ...view, x: view.x + Math.round((room.width - old.width) / 2) }, picture, room);
}

// moves only when the box is out of sight or behind one of the covers, and then to the middle. a box that is too large shows its start.
export function reveal(view: View, box: Box, room: Size, covers: readonly Box[] = []): View {
  const [left, right] = [box.left, box.right].map(at => view.x + at * view.zoom);
  const [top, bottom] = [box.top, box.bottom].map(at => view.y + at * view.zoom);
  const covered = covers.some(cover => left >= cover.left && right <= cover.right && top >= cover.top && bottom <= cover.bottom);
  const by = (first: number, last: number, space: number) =>
    !covered && first >= 0 && last <= space ? 0 : Math.round(last - first > space ? MARGIN - first : (space - first - last) / 2);
  const [x, y] = [by(left, right, room.width), by(top, bottom, room.height)];
  return x || y ? { zoom: view.zoom, x: view.x + x, y: view.y + y } : view;
}
