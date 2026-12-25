import type { ByteSource } from '../fileBytes.js';
import { bytesOf } from './bytes.js';
import { headOf } from './container.js';
import { kindOf } from './kind.js';

// what the bytes of a file look like that rizin does not recognize.
export interface Look {
  // what its first bytes say.
  kind?: string;
  // how much a byte tells, from 0 to 8 bits.
  entropy: number;
  order: 'empty' | 'regular' | 'mixed' | 'packed';
}

const BLOCK = 4096;
const MOST = 64;

function entropyOf(bytes: Uint8Array) {
  const counts = new Uint32Array(256);
  for (const byte of bytes) counts[byte]++;
  return counts.reduce((sum, count) => count ? sum - count / bytes.length * Math.log2(count / bytes.length) : sum, 0);
}

// blocks from all over the file. one that is erased or filled up says nothing about the others.
export function lookAt(source: ByteSource): Look {
  const { size } = source;
  const count = Math.min(MOST, Math.ceil(size / BLOCK));
  const step = count > 1 ? (size - BLOCK) / (count - 1) : 0;
  const found = Array.from({ length: count }, (_, i) => entropyOf(bytesOf(source, Math.max(0, Math.floor(i * step)), Math.min(size, BLOCK))));
  const filled = found.filter((bits) => bits > 1).sort((a, b) => a - b);
  const entropy = filled.length ? filled[filled.length >> 1] : 0;
  return {
    kind: kindOf(headOf(source))?.name, entropy: Math.round(entropy * 10) / 10,
    order: entropy < 1 ? 'empty' : entropy < 4.5 ? 'regular' : entropy < 7.2 ? 'mixed' : 'packed',
  };
}
