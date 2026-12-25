import { formatAddress } from '@/lib/utils/format';
import { visibleLine } from '@/lib/visibleText';
import type { RzDisasmLine } from '@/types/rizin';

export type RowText = 'rows' | 'bytes' | 'instructions';

// longer bytes, for example of a string, don't push the others aside.
const WIDEST = 30;

// lines of a listing as text. names and the source line are the ones that stand above a line.
export function listingText(lines: RzDisasmLine[], form: RowText, names: (line: RzDisasmLine) => string[] = () => [], source: (line: RzDisasmLine) => string | undefined = () => undefined): string {
  const text = ({ disasm }: RzDisasmLine) => disasm.split('\n').map(visibleLine);
  if (form === 'instructions') return lines.map(line => text(line).join('\n')).join('\n');
  const width = lines.reduce((most, { bytes }) => bytes.length > WIDEST ? most : Math.max(most, bytes.length), 0);
  return lines.flatMap(line => {
    const [first, ...rest] = text(line);
    const front = formatAddress(line.offset, 32) + (form === 'bytes' ? '  ' + line.bytes.padEnd(width) : '') + '  ';
    const [note, ...notes] = line.comment?.split('\n').map(visibleLine) ?? [];
    const written = source(line);
    return [
      ...names(line).map(name => name + ':'),
      ...written ? ['; ' + written] : [],
      front + first + (note !== undefined ? '  ; ' + note : ''),
      ...[...rest, ...notes.map(more => '; ' + more)].map(more => ' '.repeat(front.length) + more),
    ];
  }).join('\n');
}
