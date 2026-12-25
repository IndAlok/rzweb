#!/usr/bin/env node
import { readConfig } from './config.js';
import { startHost } from './host.js';
import { readOptions } from '../options.js';

try {
  const options = readOptions(process.argv.slice(2), { '--config': 'value' });
  const file = options.get('--config')?.[0];
  if (options.size && !file) throw new Error('--config needs a file.');
  const host = await startHost(readConfig(file));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void host.close().then(() => process.exit(0)));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
