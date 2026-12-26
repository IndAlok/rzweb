// inputs that node fuzz/index.mjs --keep fuzz/kept.json found, read again. each one is read completely or refused in plain words.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { fault } from '../fuzz/loop.mjs';
import { targets } from '../fuzz/readers.mjs';

const kept = JSON.parse(await readFile(new URL('../fuzz/kept.json', import.meta.url), 'utf8'));

test('every reader has kept inputs', () => assert.deepEqual(Object.keys(kept).sort(), Object.keys(targets).sort()));

for (const [name, inputs] of Object.entries(kept)) test(name, { timeout: 60_000 }, async () => {
  assert.ok(inputs.length);
  for (const input of inputs) {
    const read = async () => { await targets[name].read(new Uint8Array(inflateRawSync(Buffer.from(input, 'base64')))); };
    assert.equal(await read().then(() => undefined, fault), undefined, input);
  }
});
