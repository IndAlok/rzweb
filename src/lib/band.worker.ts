import './compat';
import { bandProfile, blockReader, type BandView } from './band';
import { runInTurns, type Work } from './idle';

// the page has no such reader, only its workers do.
declare const FileReaderSync: new () => { readAsArrayBuffer(blob: Blob): ArrayBuffer };

export interface BandQuestion { id: number; file: Blob; view: BandView; columns: number }
// without values the file could not be read.
export interface BandAnswer { id: number; values?: Float32Array }

const files = new FileReaderSync();
const running = new Map<number, () => void>();

function* answer({ id, file, view, columns }: BandQuestion): Work<BandAnswer> {
  const load = (from: number, to: number) => new Uint8Array(files.readAsArrayBuffer(file.slice(from, to)));
  try {
    return { id, values: yield* bandProfile(blockReader(load, (view.to - view.from) / columns), view, columns) };
  } catch {
    return { id };
  }
}

// an id alone calls its question off.
self.onmessage = ({ data }: MessageEvent<BandQuestion | { id: number }>) => {
  const { id } = data;
  if ('file' in data) running.set(id, runInTurns(answer(data), result => {
    running.delete(id);
    self.postMessage(result);
  }));
  else {
    running.get(id)?.();
    running.delete(id);
  }
};
