import { address64, type Address } from './location.js';
import { readableMapping } from './mappedPage.js';
import { list } from './nativeJson.js';
import { ToolError } from './toolError.js';

type Run = (command: string) => string;

export interface ChecksumRange {
  // an offset in the file, or an address that the program has when it runs.
  space: 'file' | 'mapped';
  address: Address;
  // without it, up to the end of the file or of the mapping.
  length?: number;
}

// rizin reads the whole range into memory.
export const maxChecksumBytes = 1 << 26;

// numbers whose bytes rizin prints as they lie in memory, the lowest first.
// fletcher64 is not here: rizin drops its carries, so no order gives the value of other tools.
const reversed = new Set(['adler32', 'fletcher16', 'fletcher32', 'xxhash32']);

export const checksumAlgorithms = (run: Run) =>
  (list(run, 'phlj') as { name: string; description: string }[]).map(({ name, description }) => ({ name, description }));

export function checksums(run: Run, { space, address, length }: ChecksumRange, algorithms: readonly string[], fileSize: number) {
  const at = address64(address);
  if (at == null) throw new ToolError('invalid-argument', 'Enter an unsigned 64-bit address.');
  const known = new Set(checksumAlgorithms(run).map(({ name }) => name));
  const wrong = algorithms.find(name => !known.has(name));
  if (wrong !== undefined) throw new ToolError('invalid-argument', `Rizin has no checksum "${wrong}". It has ${[...known].join(', ')}.`);
  let left: number;
  if (space === 'file') {
    left = fileSize - Number(at);
    if (left <= 0) throw new ToolError('not-found', `This file has ${fileSize} bytes.`);
  } else {
    const range = readableMapping(at, run);
    if (!range) throw new ToolError('not-found', 'No mapping contains ' + at + '.');
    left = Number(range.remaining);
  }
  const size = length ?? left;
  if (!Number.isInteger(size) || size < 1 || size > left) {
    throw new ToolError('invalid-argument', `Only ${left} bytes follow ${at} in this ${space === 'file' ? 'file' : 'mapping'}.`);
  }
  if (size > maxChecksumBytes) throw new ToolError('too-large', `A checksum covers up to ${maxChecksumBytes >> 20} MiB, and this range has ${size} bytes.`);
  const values = algorithms.map(algorithm => {
    const value = run(`ph ${algorithm} @e:io.va=${space === 'mapped'} @! ${size} @ ${at}`).trim();
    if (!value) throw new Error('Rizin returned no ' + algorithm + ' for this range.');
    return { algorithm, value, usual: reversed.has(algorithm) ? value.match(/../g)!.reverse().join('') : undefined };
  });
  return { space, address: at, length: size, checksums: values };
}
