import { toClipboard } from '@/lib/copy';
import { decodeText, textEncodings, type TextEncoding } from '@/lib/rizin/fileSearch';
import { reasonOf } from '@/lib/rizin/library';
import { toast } from '@/lib/toast';
import { downloadBytes } from '@/lib/utils/download';

export interface ByteRange {
  length: number;
  read: () => Promise<Uint8Array>;
  // a range that is too long to copy is saved without reading it.
  save?: () => Promise<Blob>;
  // of a saved range, without the extension.
  name: string;
}

export type RangeFormat = 'binary' | 'hex' | TextEncoding;

export const rangeFormats: readonly (readonly [RangeFormat, string])[] = [
  ['binary', 'Save bytes'],
  ['hex', 'Copy hex'],
  ...(Object.entries(textEncodings) as [TextEncoding, string][]).map(([encoding, label]) => [encoding, 'Copy ' + label] as const),
];

export async function copyRange({ length, read, save, name }: ByteRange, format: RangeFormat) {
  const large = length > 1024 * 1024;
  if (large && format !== 'binary') {
    toast.error('Copy up to 1 MiB or save the range as a file.');
    return;
  }
  try {
    if (large && save) return downloadBytes(await save(), name + '.bin');
    const data = await read();
    if (data.length !== length) throw new Error(`Only ${data.length} of ${length} bytes can be read here.`);
    if (format === 'binary') return downloadBytes(data, name + '.bin');
    let text;
    try {
      text = format === 'hex' ? Array.from(data, byte => byte.toString(16).padStart(2, '0')).join(' ') : decodeText(data, format);
    } catch {
      throw new Error(`These bytes are not ${textEncodings[format as TextEncoding]} text. Copy them as hex instead.`);
    }
    await toClipboard(text);
    toast.success('Range copied');
  } catch (error) {
    toast.error(reasonOf(error));
  }
}
