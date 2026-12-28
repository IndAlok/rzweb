import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { connect } from '../../mcp/test/host.mjs';

const [url, what, key] = process.argv.slice(2);
const { call, send, web, key: own } = await connect({ after() {} }, { url }, key && { key });
if (what === 'save') {
  await send('sample', await readFile('/usr/bin/true'));
  assert.equal((await web('/account', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"write":true,"commands":false}' })).status, 200);
  const { context_id } = await call('context_create', { path: 'sample' });
  const { functions } = await call('analysis_start', { context_id, depth: 1 });
  assert.ok(functions > 0);
  console.log(own);
} else {
  const { items: [{ id: context_id }] } = await call('context_list');
  const { items } = await call('list_functions', { context_id });
  assert.ok(items.length > 0);
}
process.exit();
