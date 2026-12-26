import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { test } from 'node:test';
import { inParts, skip, typeCommands } from './command-suite.mjs';
import { connect, startHost } from './host.mjs';

test('every command of commands.json does through the online server what its row says', { skip, concurrency: true }, t => inParts(t, async (t, ...part) => {
  const { client, call, send, web } = await connect(t, await startHost(t)), sent = new Set();
  await web('/account', { method: 'PATCH', body: JSON.stringify({ write: true, commands: true }) });
  await typeCommands(call, client, async path => {
    const name = basename(path);
    if (!sent.has(name)) await send(name, await readFile(path));
    sent.add(name);
    return name;
  }, ...part);
}));
