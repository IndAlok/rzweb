import { describe, expect, it } from 'vitest';
import { firstView, fitView, held, placed, reveal, zoomAt } from '../viewport';

const room = { width: 800, height: 600, corner: false };
const large = { width: 5000, height: 9000 };

describe('view of a graph', () => {
  it('shows all of a small graph at full size', () => {
    expect(fitView({ width: 300, height: 200 }, room)).toEqual({ zoom: 1, x: 250, y: 28 });
  });

  it('shows all of a large graph on request', () => {
    const { zoom, x, y } = fitView(large, room);
    expect(y + large.height * zoom).toBeLessThanOrEqual(600 - 58 + 0.001);
    expect([x + large.width * zoom < 800, y]).toEqual([true, 28]);
  });

  it('starts below the tools when it reaches their corner', () => {
    const corner = { ...room, corner: true };
    expect(fitView({ width: 300, height: 200 }, corner).y).toBe(28);
    expect(fitView({ width: 700, height: 200 }, corner).y).toBe(58);
    expect(firstView(large, corner, { left: 2000, top: 3000, right: 2100, bottom: 3100 }).y).toBe(28 - 3000);
    expect(firstView(large, corner, { left: 2000, top: 3000, right: 2600, bottom: 3100 }).y).toBe(58 - 3000);
  });

  it('starts at the left end of a block that is too wide', () => {
    expect(firstView(large, room, { left: 2000, top: 3000, right: 3000, bottom: 3100 }).x).toBe(28 - 2000);
  });

  it('starts with a block that can be read when the whole graph can not', () => {
    const view = firstView(large, room, { left: 2000, top: 3000, right: 2300, bottom: 3100 });
    expect(view).toEqual({ zoom: 1, x: 400 - 2150, y: 28 - 3000 });
  });

  it('starts with all of a graph only when its text can be read then', () => {
    const block = { left: 0, top: 0, right: 300, bottom: 80 };
    expect(firstView({ width: 700, height: 570 }, room, block).zoom).toBeCloseTo(514 / 570);
    expect(firstView({ width: 700, height: 680 }, room, block).zoom).toBe(1);
  });

  it('keeps the point below the pointer', () => {
    const view = { zoom: 0.5, x: -100, y: -200 };
    const next = zoomAt(view, 1.3, 300, 100, large, room);
    expect((300 - next.x) / next.zoom).toBeCloseTo((300 - view.x) / view.zoom);
    expect((100 - next.y) / next.zoom).toBeCloseTo((100 - view.y) / view.zoom);
  });

  it('stops zooming at both ends', () => {
    expect(zoomAt({ zoom: 1, x: 0, y: 0 }, 1000, 0, 0, large, room).zoom).toBe(4);
    expect(zoomAt({ zoom: 1, x: 0, y: 0 }, 0.00001, 0, 0, large, room).zoom).toBeGreaterThan(0.01);
  });

  it('never loses the picture', () => {
    expect(held({ zoom: 1, x: 9999, y: -99999 }, large, room)).toEqual({ zoom: 1, x: 740, y: 60 - 9000 });
    expect(held({ zoom: 1, x: -500, y: 900 }, { width: 40, height: 20 }, room)).toEqual({ zoom: 1, x: 0, y: 580 });
  });

  it('keeps the middle when the pane changes its width', () => {
    const block = { left: 2000, top: 3000, right: 2300, bottom: 3100 };
    const narrow = { ...room, width: 500 };
    const view = placed({ x: -300, y: 40, zoom: 2, room }, large, narrow, block);
    expect(view).toEqual({ x: -450, y: 40, zoom: 2 });
    expect(placed({ ...view, room: narrow }, large, room, block)).toEqual({ x: -300, y: 40, zoom: 2 });
  });

  it('makes a view again that nobody moved when the pane or the place of the tools is another one', () => {
    const block = { left: 2000, top: 3000, right: 2600, bottom: 3100 };
    const wide = { width: 1200, height: 700, corner: true };
    for (const made of [fitView, firstView]) for (const picture of [large, { width: 500, height: 300 }]) {
      const view = placed({ ...made(picture, room, block), room }, picture, wide, block);
      expect(view).toEqual(made(picture, wide, block));
      expect(placed({ ...view, room: wide }, picture, room, block)).toEqual(made(picture, room, block));
    }
  });

  it('can be read in a pane that became small', () => {
    const picture = { width: 500, height: 500 };
    const block = { left: 100, top: 200, right: 400, bottom: 300 };
    const small = { width: 320, height: 90, corner: false };
    const start = firstView(picture, room, block);
    expect(start).toEqual(fitView(picture, room));
    expect(placed({ ...start, room }, picture, small, block)).toEqual(firstView(picture, small, block));
    expect(firstView(picture, small, block).zoom).toBe(1);
  });

  it('moves only for a box that is out of sight', () => {
    const view = { zoom: 1, x: 0, y: 0 };
    expect(reveal(view, { left: 700, top: 10, right: 790, bottom: 30 }, room)).toBe(view);
    expect(reveal(view, { left: 100, top: 1000, right: 200, bottom: 1020 }, room)).toEqual({ zoom: 1, x: 0, y: 300 - 1010 });
    expect(reveal(view, { left: 100, top: 1000, right: 2000, bottom: 1020 }, room)).toMatchObject({ x: 28 - 100 });
  });

  it('brings a box to the middle that something hides', () => {
    const view = { zoom: 1, x: 0, y: 0 };
    const tools = { left: 580, top: 560, right: 792, bottom: 592 };
    expect(reveal(view, { left: 600, top: 565, right: 700, bottom: 585 }, room, [tools])).toEqual({ zoom: 1, x: -250, y: -275 });
    expect(reveal(view, { left: 500, top: 565, right: 700, bottom: 585 }, room, [tools])).toBe(view);
  });
});
