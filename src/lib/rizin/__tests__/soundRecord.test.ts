import { expect, it } from 'vitest';
import type { StoredImage } from '../../../../mcp/src/revisionImage';
import { requireSound } from '../soundRecord';

const numbers = Uint32Array.of(1), some = Uint8Array.of(1), artifactHash = 'a';
const check = (image: unknown) => () => requireSound({ contextId: 'a', rzdb: some, editHistory: undefined, image: image as StoredImage });

it('knows every way to keep changed bytes', () => {
  const pages = { format: 'pages-v1', artifactHash, pages: numbers, bytes: some };
  const blocks = { format: 'pages-v2', artifactHash, size: 1, kept: 0, pages: numbers, blocks: numbers, bytes: some };
  for (const image of [undefined, some, pages, blocks]) expect(check(image)).not.toThrow();
  for (const image of ['x', {}, { ...pages, pages: some }, { ...pages, bytes: null }, { ...blocks, blocks: undefined }, { ...blocks, size: -1 }, { ...blocks, kept: NaN }])
    expect(check(image)).toThrow('This saved state is damaged. Open an earlier one from the history of the project.');
});
