import assert from 'node:assert/strict';
import { test } from 'node:test';
import { newer } from './take-engine.mjs';

const pin = { url: 'https://engines.test/engine', manifest: 'a'.repeat(64) };
const next = { manifest: 'b'.repeat(64), commit: 'c'.repeat(40) };
const serve = (body, status = 200) => async place => {
  assert.equal(place, 'https://engines.test/engine/newest.json');
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
};

test('a newer engine is named with the commit that builds it', async () => {
  assert.deepEqual(await newer(pin, serve({ ...next, id: 'b'.repeat(16), before: [] })), next);
});

test('nothing is taken without a newer one', async () => {
  assert.match((await newer(pin, serve({ ...next, manifest: pin.manifest }))).reason, /has the newest/);
  assert.match((await newer(pin, serve('', 404))).reason, /does not exist yet/);
  assert.match((await newer({ ...pin, manifest: '' }, serve(next))).reason, /names no engine yet/);
});

test('a broken answer is no engine', async () => {
  for (const body of [{}, { ...next, commit: '$(id)' }, { ...next, manifest: 'b' }, '<html>'])
    await assert.rejects(newer(pin, serve(body)));
  await assert.rejects(newer(pin, serve('', 500)), /HTTP 500/);
});
