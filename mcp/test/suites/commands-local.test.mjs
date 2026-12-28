import { test } from 'node:test';
import { workspace } from '../client.mjs';
import { inParts, skip, typeCommands } from './typed.mjs';

test('every command of commands.json does through the local server what its row says', { skip, concurrency: 4 }, t => inParts(t, async (t, ...part) => {
  const { client, call } = await workspace(t, true, true);
  await typeCommands(call, client, undefined, ...part);
}));
