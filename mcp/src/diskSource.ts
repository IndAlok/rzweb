import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { cached, type ByteSource } from './fileBytes.js';
import { ToolError } from './toolError.js';

export interface DiskSource extends ByteSource {
  // where it is now.
  path: string;
  close(): void;
}

export const fileDamaged = () => new ToolError('damaged-project', 'The original file of this project was changed on disk.');

// a file that stays open and is read in pieces.
export function diskSource(path: string, changed = fileDamaged): DiskSource {
  const fd = openSync(path, 'r');
  const { size } = fstatSync(fd);
  return {
    path,
    close: () => closeSync(fd),
    ...cached({
      size,
      read(at, target) {
        for (let done = 0; done < target.length;) {
          let count = 0;
          try {
            count = readSync(fd, target, done, target.length - done, at + done);
          } catch {
            // handled like a file that ends too early.
          }
          if (!count) throw changed();
          done += count;
        }
      },
    }),
  };
}
