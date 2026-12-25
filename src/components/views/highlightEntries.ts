import type { MenuItem } from '@/components/ui';
import { tintOf } from '@/lib/rizin/listing';
import { highlightColors } from '../../../mcp/src/annotation';

// the colours of a highlight. one that a command chose is among them.
export function highlightEntries(color = '', pick: (color: string) => void): MenuItem[] {
  const known: readonly string[] = highlightColors;
  return [
    { label: 'No highlight', choice: true, checked: !color, run: () => pick('') },
    ...[...known, ...color && !known.includes(color) ? [color] : []]
      .map(name => ({ label: name[0].toUpperCase() + name.slice(1), swatch: tintOf(name), choice: true, checked: name === color, run: () => pick(name) })),
  ];
}
