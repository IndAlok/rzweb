import type { MenuEntry } from '@/components/ui';
import { textEncodings, type TextEncoding } from '@/lib/rizin/fileSearch';
import type { ByteSearch } from './useByteSearch';

export const byteOrders = (big: boolean) => big ? 'Big-endian (click for little-endian)' : 'Little-endian (click for big-endian)';

// the same choices for a pane that has no room for them.
export function searchEntries({ query, act: { change } }: ByteSearch): MenuEntry[] {
  const { kind, encoding, caseInsensitive, intWidth, floatWidth, bigEndian } = query;
  if (kind === 'hex') return [];
  if (kind === 'string') return [
    { label: 'Match case', run: () => change({ caseInsensitive: !caseInsensitive }), checked: !caseInsensitive },
    { label: 'Encoding', hint: textEncodings[encoding], items: () => Object.entries(textEncodings).map(([value, name]) =>
      ({ label: name, run: () => change({ encoding: value as TextEncoding }), checked: value === encoding, choice: true })) },
    null,
  ];
  return [
    { label: 'Width', hint: kind === 'int' ? intWidth + ' bytes' : floatWidth + ' bits', items: () => kind === 'int'
      ? ([1, 2, 4, 8] as const).map(width => ({ label: width === 1 ? '1 byte' : width + ' bytes', run: () => change({ intWidth: width }), checked: width === intWidth, choice: true }))
      : ([32, 64] as const).map(width => ({ label: width + ' bits', run: () => change({ floatWidth: width }), checked: width === floatWidth, choice: true })) },
    { label: 'Big-endian', run: () => change({ bigEndian: !bigEndian }), checked: bigEndian },
    null,
  ];
}
