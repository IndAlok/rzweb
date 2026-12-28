import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { newKey } from '../mcp/dist/host/accountKey.js';

const authorization = 'Bearer ' + newKey();

function ask(method, path, body, headers) {
  return new Promise((resolve, reject) => {
    const asked = request({ socketPath: process.argv[2], method, path, timeout: 120000, headers: { host: 'localhost', authorization, 'content-length': body.length, ...headers } }, async response => {
      try {
        const text = Buffer.concat(await response.toArray()).toString();
        if (response.statusCode >= 300) throw new Error(`${path} answers ${response.statusCode} ${text.slice(0, 300)}`);
        resolve(text);
      } catch (error) {
        reject(error);
      }
    });
    asked.on('timeout', () => asked.destroy(new Error('no answer within two minutes'))).on('error', reject).end(body);
  });
}

async function call(name, input) {
  const meta = { protocolVersion: '2026-07-28', clientInfo: { name: 'trial', version: '1' }, clientCapabilities: {} };
  const _meta = Object.fromEntries(Object.entries(meta).map(([key, value]) => ['io.modelcontextprotocol/' + key, value]));
  const text = await ask('POST', '/mcp', Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: input, _meta } })), {
    'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': meta.protocolVersion, 'mcp-method': 'tools/call', 'mcp-name': name,
  });
  const messages = text.startsWith('{') ? [text] : text.split('\n').filter(line => line.startsWith('data: ')).map(line => line.slice(6));
  const { result, error } = JSON.parse(messages.at(-1));
  if (!result || result.isError) throw new Error(`${name}: ${error?.message ?? result.content[0].text}`);
  return JSON.parse(result.content[0].text);
}

try {
  await ask('PUT', '/files/true', await readFile('/usr/bin/true'));
  const { context_id } = await call('context_create', { path: 'true' });
  const { functions } = await call('analysis_start', { context_id, depth: 1 });
  if (!functions) throw new Error('no function was found in /usr/bin/true');
} catch (error) {
  console.log('no program can be opened with it: ' + error.message);
  process.exitCode = 1;
}
