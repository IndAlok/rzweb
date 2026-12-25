import type { MenuEntry } from '@/components/ui';
import { copyRange, rangeFormats } from '@/lib/copyRange';
import type { Address } from '@/lib/rizin/analysisModel';
import type { RowText } from '@/lib/rizin/listingText';
import { keyText, MOD_KEY } from '@/lib/shortcuts';
import { formatAddressShort } from '@/lib/utils/format';
import type { RzDisasmLine } from '@/types/rizin';

// instructions as text, or their bytes in the usual forms.
export function copyEntries(lines: RzDisasmLine[], copy: (form: RowText) => void, onRead: (address: Address, length: number) => Promise<Uint8Array>): MenuEntry[] {
  const bytes = {
    length: lines.reduce((sum, { size }) => sum + size, 0),
    name: 'memory-' + formatAddressShort(lines[0].offset).slice(2),
    // the listing cuts the bytes of long data.
    read: async () => {
      const parts = await Promise.all(lines.map(({ offset, size, bytes: hex }) =>
        hex.length === size * 2 ? (hex.match(/../g) ?? []).map(pair => parseInt(pair, 16)) : onRead(offset, size)));
      return Uint8Array.from(parts.flatMap(part => [...part]));
    },
  };
  return [
    { label: 'With addresses', keys: keyText([MOD_KEY, 'C']), run: () => copy('rows') },
    { label: 'With addresses and bytes', run: () => copy('bytes') },
    { label: lines.length > 1 ? 'Instructions only' : 'Instruction only', run: () => copy('instructions') },
    null,
    ...rangeFormats.map(([format, label]) => ({ label, run: () => void copyRange(bytes, format) })),
  ];
}
