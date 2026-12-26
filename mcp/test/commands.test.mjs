import { test } from 'node:test';
import { workspace } from './client.mjs';
import { skip, typeCommands } from './command-suite.mjs';

test('every command of commands.json does through the local server what its row says', { skip, timeout: 900_000 }, async t => {
  const { client, call } = await workspace(t, true, true);
  await typeCommands(call, client);
});
