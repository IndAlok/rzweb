import { cached, CHUNK, FileBytes, fileGone, joinBytes, wholeFileBytes, type ByteSource } from '../../../mcp/src/fileBytes';

const PART = 1 << 18;
// workers only: the page cannot read a blob synchronously.
declare const FileReaderSync: new () => { readAsArrayBuffer(blob: Blob): ArrayBuffer };

function checksum(bytes: Uint8Array) {
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2);
  let sum = bytes.length;
  for (let i = 0; i < words.length; i++) sum = Math.imul(sum ^ words[i], 0x01000193) + (sum >>> 15) | 0;
  for (let i = words.length * 4; i < bytes.length; i++) sum = Math.imul(sum ^ bytes[i], 0x01000193) | 0;
  return sum | 1;
}

// a disk file can change under a blob, and not every browser says so.
function blobSource(blob: Blob, picked?: string): ByteSource {
  let reader: InstanceType<typeof FileReaderSync> | undefined;
  const seen = new Int32Array(picked ? Math.ceil(blob.size / PART) : 0);
  const gone = () => picked ? fileGone(picked) : new Error('The browser can no longer read this file from its storage. Reload the page.');
  const source = cached({
    size: blob.size,
    read(at, target) {
      let bytes: Uint8Array;
      reader ??= new FileReaderSync();
      try {
        bytes = new Uint8Array(reader.readAsArrayBuffer(blob.slice(at, at + target.length)));
      } catch {
        throw gone();
      }
      if (bytes.length !== target.length) throw gone();
      if (picked) for (let part = Math.ceil(at / PART); part * PART < at + bytes.length; part++) {
        const end = Math.min((part + 1) * PART, blob.size) - at;
        if (end > bytes.length) break;
        const sum = checksum(bytes.subarray(part * PART - at, end));
        if (seen[part] && seen[part] !== sum) throw gone();
        seen[part] = sum;
      }
      target.set(bytes);
    },
  }, PART);
  return { ...source, blob };
}

export const wholeBytes = async (data: Uint8Array | Blob) => data instanceof Uint8Array ? data : new Uint8Array(await data.arrayBuffer());

// a blob is a stored file, a picked file has a name.
export async function openBytes(data: Uint8Array | Blob) {
  if (data instanceof Uint8Array) return FileBytes.of(data);
  if (data.size > wholeFileBytes) return new FileBytes(blobSource(data, (data as Partial<File>).name));
  return FileBytes.of(await wholeBytes(data));
}

export function toBlob(file: FileBytes) {
  const { data, blob } = file.source;
  const parts: BlobPart[] = [];
  let written: Uint8Array[] = [];
  const flush = () => {
    if (written.length) parts.push(joinBytes(written) as Uint8Array<ArrayBuffer>);
    written = [];
  };
  for (const piece of file.pieces()) {
    if ('data' in piece) {
      if (written.push(piece.data) === 256) flush();
      continue;
    }
    flush();
    if ('from' in piece) {
      const end = piece.from + piece.size;
      parts.push(data ? data.subarray(piece.from, end) as Uint8Array<ArrayBuffer> : blob!.slice(piece.from, end));
    } else {
      const zeros = new Blob([new Uint8Array(Math.min(piece.zeros, CHUNK))]);
      for (let left = piece.zeros; left > 0; left -= CHUNK) parts.push(left < CHUNK ? zeros.slice(0, left) : zeros);
    }
  }
  flush();
  return new Blob(parts);
}

export const joinParts = (parts: (Uint8Array | FileBytes)[]) =>
  new Blob(parts.map((part) => part instanceof FileBytes ? toBlob(part) : part as Uint8Array<ArrayBuffer>));
