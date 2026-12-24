import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { Sha256, sha256 } from '../../../../mcp/src/sha256';

// more than the hash takes in at once.
const data = Uint8Array.from({ length: 2 ** 20 + 300000 }, (_, i) => (i * 2654435761) >>> 13);
const expected = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

it('hashes every length around the size of a block', () => {
  for (let size = 0; size < 200; size++) expect(new Sha256().update(data.subarray(0, size)).digest()).toBe(expected(data.subarray(0, size)));
});

it('does not care where the pieces begin and end', async () => {
  const hash = new Sha256();
  for (let at = 0, size = 1; at < data.length; at += size, size = (size * 7 + 3) % 1000) hash.update(data.subarray(at, at + size));
  expect(hash.digest()).toBe(expected(data));
  expect(await sha256(data)).toBe(expected(data));
});

it('counts more than 512 mib, where the length in bits needs more than 32 of them', { timeout: 120_000 }, () => {
  const piece = new Uint8Array(2 ** 22);
  const [ours, theirs] = [new Sha256(), createHash('sha256')];
  for (let i = 0; i < 129; i++) {
    ours.update(piece);
    theirs.update(piece);
  }
  expect(ours.digest()).toBe(theirs.digest('hex'));
});
