#!/usr/bin/env node
import { readConfig } from './config.js';
import { startHost } from './host.js';
import { engineFolder } from '../engineFolder.js';
import { versionLines } from '../versionLines.js';
import { asksForHelp, asksForVersion, helpText, readOptions, type Option } from '../options.js';

const known: Record<string, Option> = { '--config': { kind: 'value', value: 'file', text: 'The settings of the server, as docs/server.md lists them.' } };

async function main() {
  const args = process.argv.slice(2);
  if (asksForHelp(args)) return void process.stdout.write(helpText(known));
  const options = readOptions(args.filter(arg => arg !== '--version'), known);
  const file = options.get('--config')?.[0];
  if (options.size && !file) throw new Error('--config needs a file.');
  if (asksForVersion(args)) return void process.stdout.write(versionLines(() => file ? readConfig(file).engine : engineFolder()));
  const host = await startHost(readConfig(file));
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void host.close().then(() => process.exit(0)));
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
