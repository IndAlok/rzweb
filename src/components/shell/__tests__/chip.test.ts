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

it('a list names its own command, not the last one that the engine ran', () => {
  const log = new EngineLog();
  log.add('open', { commands: [command('ij', 500)], more: 0 });
  expect(commandOf(log, 'strings')).toBeNull();
  log.add(null, { commands: [command('iij', 900), command('izzj', 4000, 20), command('iSj', 700)], more: 0 });
  log.add(null, { commands: [command('aaa', 90_000, 800)], more: 0 });
  const named = (view: Parameters<typeof commandOf>[1]) => commandOf(log, view)?.command;
  expect(named('strings')).toMatchObject({ command: 'izzj', ms: 20, size: 4000 });
  expect(commandOf(log, 'strings')?.request).toMatchObject({ ms: 20, size: 4000 });
  expect([named('imports'), named('exports'), named('sections'), named('info')].map(found => found?.command)).toEqual(['iij', undefined, 'iSj', 'ij']);
  log.add('readRecords', { commands: [command('e asm.arch', 5, 9), command('isj', 0), command('omlj', 3000)], more: 0 });
  expect(named('explorer')?.command).toBe('isj');
  const [at, names, sites] = [command('afij @ 0x10', 300), command('aflq', 5000), command('pdj 1 @@@= 0x10 32', 90_000)];
  for (const [commands, found] of [
    [[at, names, sites], 'afij @ 0x10'],
    [[at, command('afxj @ 0x10', 40), names], 'afxj @ 0x10'],
    [[command('afij @ 0x14', 2), command('axtj @ 0x14', 90), command('axfj @ 0x14', 200), names, sites], 'axtj @ 0x14'],
  ] as const) {
    log.add('getXrefs', { commands: [...commands], more: 0 });
    expect(named('xrefs')?.command).toBe(found);
  }
});

it('writes times and sizes short', () => {
  expect([0.04, 3.21, 99.6, 412.4, 1240, 32_900].map(duration)).toEqual(['0.0 ms', '3.2 ms', '100 ms', '412 ms', '1.2 s', '33 s']);
  expect([0, 812, 16_700, 4_800_000].map(amount)).toEqual(['0 B', '812 B', '16.3 KiB', '4.6 MiB']);
});

it('blames the command that failed, not the one that gave the answer', () => {
  const log = new EngineLog();
  const [strings, main] = [command('izzj', 9000), { ...command('iMj', 0), failed: true }];
  for (const commands of [[strings], [strings, main], [main, strings, main], [main]]) log.add(null, { commands, more: 0 });
  expect(log.requests.map(trouble)).toEqual(['', '1 other failed', '2 others failed', 'failed']);
});
