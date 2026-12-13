import { expect, it } from 'vitest';
import { hashNames } from '../../../../mcp/src/fileHashes';

it('calculates a hash once, however often the setting names it', () => {
  const answers: Record<string, string> = {
    olj: '[{"raised":true,"size":20000000}]',
    'e bin.hashes.default': `${'md5,'.repeat(5000)} sha1,,md5\n`,
  };
  expect(hashNames(command => answers[command])).toEqual(['md5', 'sha1']);
});
