import { cssVarHex, mixed } from '@/lib/utils';
import type { Hue } from '@/lib/rizin/operands';

// the colours of the theme for a canvas, which knows no css variables.
export interface Look {
  sheet: string;
  chrome: string;
  rule: string;
  edge: string;
  // around a block.
  border: string;
  ink: string;
  // the edges by their kind, and paler ones for a graph that is far away.
  edges: readonly string[];
  distant: readonly string[];
  text: Record<Hue, string>;
  // a block whose text cannot be read is an area.
  areas: Record<Hue | 'plain', string>;
}

const hues = ['func', 'lib', 'text', 'data', 'ext', 'flow'] as const;

export const FORCED = '(forced-colors: active)';
// the colours of a system that chooses them itself. the page has them without asking.
const system: Record<string, string> = { '--sheet': 'Canvas', '--chrome': 'Canvas', '--rule': 'GrayText', '--edge': 'GrayText', '--func': 'LinkText', '--lib': 'LinkText', '--text': 'LinkText' };

function readSystem(name: string) {
  const probe = document.body.appendChild(document.createElement('i'));
  probe.style.color = system[name] ?? 'CanvasText';
  const parts = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3);
  probe.remove();
  return '#' + parts.map(part => Number(part).toString(16).padStart(2, '0')).join('');
}

export function readLook(forced: boolean): Look {
  const read = forced ? readSystem : cssVarHex;
  const [sheet, rule, edge, ink2, ink3] = ['--sheet', '--rule', '--edge', '--ink-2', '--ink-3'].map(read);
  const each = (of: (hue: typeof hues[number]) => string) => Object.fromEntries(hues.map(hue => [hue, of(hue)])) as Record<typeof hues[number], string>;
  const plain = mixed(sheet, edge, 0.4);
  const edges = [read('--text'), read('--danger'), edge];
  return {
    sheet, rule, edge, border: mixed(rule, edge, 0.35), chrome: read('--chrome'), ink: read('--ink'),
    edges, distant: edges.map(color => mixed(sheet, color, 0.45)),
    text: { ...each(hue => read('--' + hue)), 'ink-2': ink2, 'ink-3': ink3 },
    areas: { ...each(hue => mixed(sheet, read('--fill-' + hue), 0.5)), 'ink-2': plain, 'ink-3': plain, plain },
  };
}
