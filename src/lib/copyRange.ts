import { toClipboard } from '@/lib/copy';
import { decodeText, textEncodings, type TextEncoding } from '@/lib/rizin/fileSearch';
import { toast } from '@/lib/toast';
import { downloadBytes } from '@/lib/utils/download';

export interface ByteRange {
  length: number;
  read: () => Promise<Uint8Array>;
  // a range that can be longer than the memory.
  file?: () => Promise<Blob>;
  // of a saved range, without the extension.
  name: string;
}

export type RangeFormat = 'binary' | 'hex' | TextEncoding;

export const rangeFormats: readonly (readonly [RangeFormat, string])[] = [
  ['binary', 'Save bytes'],
  ['hex', 'Copy hex'],
  ...(Object.entries(textEncodings) as [TextEncoding, string][]).map(([encoding, label]) => [encoding, 'Copy ' + label] as const),
];

export async function copyRange({ length, read, file, name }: ByteRange, format: RangeFormat) {
  if (length > 1024 * 1024 && format !== 'binary') {
    toast.error('Copy up to 1 MiB or save the range as a file.');
    return;
  }
  try {
    const data = await (format === 'binary' && file ? file() : read());
    const size = data instanceof Blob ? data.size : data.length;
    if (size !== length) throw new Error(`Only ${size} of ${length} bytes can be read here.`);
    if (format === 'binary' || data instanceof Blob) return downloadBytes(data, name + '.bin');
    let text;
    try {
      text = format === 'hex' ? Array.from(data, byte => byte.toString(16).padStart(2, '0')).join(' ') : decodeText(data, format);
    } catch {
      throw new Error(`These bytes are not ${textEncodings[format as TextEncoding]} text. Copy them as hex instead.`);
    }
    await toClipboard(text);
    toast.success('Range copied');
  } catch (error) {
    toast.error(error instanceof Error ? error.message : String(error));
  }
}
