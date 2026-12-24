import { formatAddress, plainText } from '@/lib/utils/format';
import type { RzDisasmLine } from '@/types/rizin';

export type RowText = 'rows' | 'bytes' | 'instructions';

// longer bytes, for example of a string, don't push the others aside.
const WIDEST = 30;

// lines of a listing as text. names are the ones that stand above a line.
export function listingText(lines: RzDisasmLine[], form: RowText, names: (line: RzDisasmLine) => string[] = () => []): string {
  const text = ({ disasm }: RzDisasmLine) => disasm.split('\n').map(plainText);
  if (form === 'instructions') return lines.map(line => text(line).join('\n')).join('\n');
  const width = Math.max(0, ...lines.map(({ bytes }) => bytes.length).filter(length => length <= WIDEST));
  return lines.flatMap(line => {
    const [first, ...rest] = text(line);
    const front = formatAddress(line.offset, 32) + (form === 'bytes' ? '  ' + line.bytes.padEnd(width) : '') + '  ';
    const [note, ...notes] = line.comment?.split('\n').map(plainText) ?? [];
    return [
      ...names(line).map(name => name + ':'),
      front + first + (note !== undefined ? '  ; ' + note : ''),
      ...[...rest, ...notes.map(more => '; ' + more)].map(more => ' '.repeat(front.length) + more),
    ];
  }).join('\n');
}
