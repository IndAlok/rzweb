import { toast } from 'sonner';
import { decodeText, textEncodings, type TextEncoding } from '@/lib/rizin/fileSearch';
import { downloadBytes } from '@/lib/utils/download';

interface Props {
  length: number;
  read: () => Promise<Uint8Array>;
  // a range that can be longer than the memory.
  file?: () => Promise<Blob>;
  // of a saved range, without the extension.
  name: string;
}

export function CopyRange({ length, read, file, name }: Props) {
  const copy = async (format: string) => {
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
        text = format === 'hex' ? Array.from(data, byte => byte.toString(16).padStart(2, '0')).join(' ')
          : decodeText(data, format as TextEncoding);
      } catch {
        throw new Error(`These bytes are not ${textEncodings[format as TextEncoding]} text. Copy them as hex instead.`);
      }
      await navigator.clipboard.writeText(text);
      toast.success('Range copied');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <select value="" aria-label="Copy or save range" className="rounded border bg-background p-1" onChange={event => void copy(event.target.value)}>
      <option value="">Copy or save</option>
      <option value="binary">Save bytes</option>
      <option value="hex">Copy hex</option>
      {Object.entries(textEncodings).map(([encoding, label]) => <option key={encoding} value={encoding}>Copy {label}</option>)}
    </select>
  );
}
