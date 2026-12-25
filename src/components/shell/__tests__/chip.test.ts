import { expect, it } from 'vitest';
import { EngineLog } from '@/lib/rizin/engineLog';
import { VIEWS } from '@/lib/views';
import { amount, commandOf, duration, trouble } from '../chip';

const command = (text: string, size: number, ms = 1) => ({ command: text, ms, size, failed: false });

it('shows the command that filled the view, not the small ones around it', () => {
  const log = new EngineLog();
  for (const { id } of VIEWS) expect(commandOf(log, id)).toBeNull();
  log.add('getFunctionDetails', { commands: [command('afij @ 0x10', 300), command('pdfj @ 0x10', 9000, 3)], more: 0 });
  log.add('describeAddress', { commands: [command('iS.j @ 0x10', 20_000)], more: 0 });
  expect(commandOf(log, 'disasm')?.command.command).toBe('pdfj @ 0x10');
  expect(commandOf(log, 'terminal')).toBeNull();
  log.add('executeCommand', { commands: [], more: 0 });
  expect(commandOf(log, 'terminal')).toBeNull();
});

it('writes times and sizes short', () => {
  expect([0.04, 3.21, 99.6, 412.4, 1240, 32_900].map(duration)).toEqual(['0.0 ms', '3.2 ms', '100 ms', '412 ms', '1.2 s', '33 s']);
  expect([0, 812, 16_700, 4_800_000].map(amount)).toEqual(['0 B', '812 B', '16.7 kB', '4.8 MB']);
});

it('blames the command that failed, not the one that gave the answer', () => {
  const log = new EngineLog();
  const [strings, main] = [command('izzj', 9000), { ...command('iMj', 0), failed: true }];
  for (const commands of [[strings], [strings, main], [main, strings, main], [main]]) log.add(null, { commands, more: 0 });
  expect(log.requests.map(trouble)).toEqual(['', '1 other failed', '2 others failed', 'failed']);
});
