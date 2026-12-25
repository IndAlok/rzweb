#!/usr/bin/env node
import { readConfig } from './config.js';
import { startHost } from './host.js';

const [option, file, ...rest] = process.argv.slice(2);

try {
  if (rest.length || (option !== undefined && (option !== '--config' || !file))) throw new Error('Usage: node dist/host/index.js [--config <file>]');
  const host = await startHost(readConfig(file));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void host.close().then(() => process.exit(0)));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
