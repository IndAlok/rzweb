import { runnerImport } from 'vite';
import { expect, it } from 'vitest';

interface Hosted { default: { fetch(request: Request, env: Record<string, unknown>): Promise<Response> } }

it('refuses every request to the hosted sketch until a key is set', async () => {
  const { module: { default: hosted } } = await runnerImport<Hosted>('hosted/src/index.ts');
  const call = (headers: Record<string, string>, env: object, method = 'tools/list') => hosted.fetch(new Request('https://hosted.test/mcp', {
    method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }),
  }), { ENGINE_URL: '', ...env });
  for (const env of [{}, { MCP_API_KEY: '' }]) {
    expect((await call({}, env)).status).toBe(503);
    expect((await call({ Authorization: 'Bearer ' }, env)).status).toBe(503);
    expect((await call({ Authorization: 'Bearer undefined' }, env)).status).toBe(503);
  }
  const env = { MCP_API_KEY: 'key' };
  expect((await call({}, env)).status).toBe(401);
  const reply = await call({ Authorization: 'Bearer key' }, env, 'initialize');
  expect(reply.status).toBe(200);
  expect((await reply.json()).result.capabilities).toEqual({ tools: {} });
}, 60000);
