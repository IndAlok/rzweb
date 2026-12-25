import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { cached, type ByteSource } from './fileBytes.js';
import { ToolError } from './toolError.js';

export interface DiskSource extends ByteSource {
  // where it is now.
  path: string;
  modified: number;
}

// a file that is read in pieces. it is open only while it is read: on windows nobody could replace it otherwise.
export function diskSource(path: string): DiskSource {
  const { size, mtimeMs } = statSync(path);
  const source: DiskSource = {
    path,
    modified: mtimeMs,
    ...cached({
      size,
      read(at, target) {
        let done = 0;
        let fd: number | undefined;
        try {
          fd = openSync(source.path, 'r');
          if (fstatSync(fd).mtimeMs === mtimeMs) {
            for (let count = 1; count && done < target.length; done += count) count = readSync(fd, target, done, target.length - done, at + done);
          }
        } catch {
          // handled like a file that ends too early.
        } finally {
          if (fd !== undefined) closeSync(fd);
        }
        if (done < target.length) throw new ToolError('damaged-project', 'The original file of this project was changed on disk.');
      },
    }),
  };
  return source;
}
