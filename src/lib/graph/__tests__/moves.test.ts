import { describe, expect, it } from 'vitest';
import type { GraphEdge } from '@/lib/rizin/graphs';
import type { RzDisasmLine } from '@/types/rizin';
import type { Block } from '../blocks';
import { layoutGraph } from '../layout';
import { moved } from '../moves';
import { layoutShape, metricsOf, shapeOf, spotAt, spotBox, spotOf, type Picture } from '../picture';
import { strokesOf } from '../strokes';

const metrics = metricsOf('12px monospace', 12, 7, 17);
// rows are addresses, and 0 stands for a line without one.
const block = (id: string, ...rows: number[]): Block => ({
  node: { id, label: id, offset: rows.find(Boolean) }, address: id, name: '', width: 20,
  rows: rows.map(offset => ({ line: offset ? { offset } as RzDisasmLine : undefined, runs: () => [] })),
});
const picture = (blocks: Block[], edges: GraphEdge[]): Picture => {
  const shape = shapeOf(blocks, edges, metrics);
  const layout = layoutGraph(layoutShape(shape, false));
  return { ...shape, ...layout, ...strokesOf(layout, edges.map(() => 0)) };
};
// a condition with two ways that meet again, and a loop back to the condition.
const diamond = picture(
  [block('top', 0, 0x10, 0x11), block('left', 0x20, 0x21), block('right', 0x30), block('end', 0x40, 0x41)],
  [{ source: 'top', target: 'right', type: 'jump' }, { source: 'top', target: 'left', type: 'fail' }, { source: 'left', target: 'end', type: 'jump' },
    { source: 'right', target: 'end' }, { source: 'end', target: 'top', type: 'jump' }],
);
const [top, left, right, end] = [0, 1, 2, 3];

describe('keys in a graph', () => {
  it('go through the instructions of a block and then along the edge', () => {
    expect(moved(diamond, { block: top, row: 1 }, 'ArrowDown')).toEqual({ block: top, row: 2 });
    expect(moved(diamond, { block: top, row: 2 }, 'ArrowDown')).toEqual({ block: left, row: 0 });
    expect(moved(diamond, { block: end, row: 0 }, 'ArrowUp')).toEqual({ block: left, row: 1 });
  });

  it('skip lines without an instruction', () => {
    expect(moved(diamond, { block: left, row: 0 }, 'ArrowUp')).toEqual({ block: top, row: 2 });
    expect(moved(diamond, { block: top, row: -1 }, 'ArrowDown')).toEqual({ block: top, row: 1 });
  });

  it('go back to the start of a loop from its last instruction', () => {
    expect(moved(diamond, { block: end, row: 1 }, 'ArrowDown')).toEqual({ block: top, row: 1 });
    expect(moved(diamond, { block: top, row: 1 }, 'ArrowUp')).toEqual({ block: end, row: 1 });
  });

  it('go to the block beside, to the next one, to the entry and to the end', () => {
    expect(moved(diamond, { block: left, row: 1 }, 'ArrowRight')).toEqual({ block: right, row: 0 });
    expect(moved(diamond, { block: right, row: 0 }, 'ArrowLeft')).toEqual({ block: left, row: 0 });
    expect(moved(diamond, { block: right, row: 0 }, 'ArrowRight')).toEqual({ block: right, row: 0 });
    expect(moved(diamond, { block: top, row: 1 }, 'PageDown')).toEqual({ block: left, row: 0 });
    expect(moved(diamond, { block: end, row: 1 }, 'PageUp')).toEqual({ block: left, row: 0 });
    expect(moved(diamond, { block: end, row: 1 }, 'Home')).toEqual({ block: top, row: 1 });
    expect(moved(diamond, { block: top, row: 1 }, 'End')).toEqual({ block: end, row: 1 });
    expect(moved(diamond, { block: top, row: 1 }, 'q')).toBeUndefined();
  });

  it('stay in a block that nothing is linked to', () => {
    const alone = picture([block('a', 0x10)], []);
    for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'PageDown']) expect(moved(alone, { block: 0, row: 0 }, key)).toEqual({ block: 0, row: 0 });
  });
});

describe('places in a graph', () => {
  it('finds the row below the pointer', () => {
    const box = spotBox(diamond, { block: right, row: 0 });
    expect(spotAt(diamond, box.left + 1, box.top + 1)).toEqual({ block: right, row: 0 });
    expect(spotAt(diamond, box.left + 1, box.top - 10)).toEqual({ block: right, row: -1 });
    expect(spotAt(diamond, box.left - 5, box.top)).toBeNull();
  });

  it('finds the row of an address, also inside of an instruction', () => {
    expect(spotOf(diamond, 'left', 0x21)).toEqual({ block: left, row: 1 });
    expect(spotOf(diamond, 'left', 0x2f)).toEqual({ block: left, row: 1 });
    expect(spotOf(diamond, 'gone', 0x21)).toBeNull();
    expect(spotOf(diamond, 'left', undefined)).toEqual({ block: left, row: -1 });
  });
});
