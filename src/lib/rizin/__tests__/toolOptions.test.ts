import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { optionAnswers, sentenceOf, tools } from '../../../../mcp/src/toolOptions';
import { unavailableIn } from '../../../../mcp/src/unavailable';
import { fixture, fixtures, native, parity, startSession } from './engine';
import { stripAnsi } from '../../utils/format';
import toolHelp from './toolHelp.json';

const folder = dirname(native ?? '');
const answer = (tool: string, args: string[]) => stripAnsi(execFileSync(join(folder, tool), args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));

it('a typed option is answered with its own sentence', () => {
  const typed = unavailableIn('rz-hash -a md5 -B 4096 file')!;
  expect(typed).toMatch(/^rz-hash is a program of its own, which cannot be started here\. -a: .*-B: `ph md5 @! 16 @@s:/);
  expect(unavailableIn('!rz-bin -zzj a')).toMatch(/-zz: `izz` .* -j: /);
  expect(optionAnswers('rz-ax', '=16 -77 -s 434a50').map(each => each.split(':')[0])).toEqual(['=', '-s']);
  expect(optionAnswers('rz-diff', '-t lines -0 -x a b')).toEqual([`-t: ${sentenceOf('rz-diff', 't', 'lines')}`, `-0: ${sentenceOf('rz-diff', '0')}`]);
  expect(optionAnswers('rz-hash', '-X a')).toEqual(['-X: rz-hash has no such option.']);
  for (const line of ['rz-hash', 'rz-hash -h', 'rz-hash file', 'rz-gg -a x86']) expect(unavailableIn(line), line).toMatch(/started here\. `/);
});

it('every option that a program reads has a sentence', () => {
  for (const [tool, { letters, options }] of Object.entries(tools)) if (Object.keys(options).length)
    expect([...letters.replaceAll(':', '')].filter(option => option !== 'h' && !sentenceOf(tool, option)), tool).toEqual([]);
});

parity('the table has every option in the help of the programs, and no other', () => {
  for (const [tool, { letters, options }] of Object.entries(tools)) {
    const recorded = (toolHelp as Record<string, string[]>)[tool];
    const { stdout, stderr, error } = spawnSync(join(folder, tool), ['-h'], { encoding: 'utf8' });
    // not built for every machine.
    if (error && !recorded) throw error;
    const lines = error ? recorded : stripAnsi(stdout + stderr).split('\n');
    if (recorded) expect(lines, tool).toEqual(recorded);
    const rows = lines.map(line => /^ (?:-(\S+?)(?:, -(\S+))?|(=)N)(?: +(\S+))?(?: |$)/.exec(line)).filter(row => row !== null);
    const named = rows.flatMap(([, first, second, equals]) => [first, second, equals].filter(option => option !== undefined));
    expect(named.length, tool).toBeGreaterThan(4);
    // rz-find's help lists three options it no longer reads.
    expect(named.filter(option => !letters.includes(option[0])), tool).toEqual(tool === 'rz-find' ? ['B', 'C', 'r'] : []);
    if (!Object.keys(options).length) continue;
    expect(named.filter(option => !/^h+$/.test(option) && option !== 'v' && !options[option]), tool).toEqual([]);
    if (tool === 'rz-diff') expect(rows.filter(([, option]) => option === 't').map(row => row[4]).filter(value => !options['t ' + value])).toEqual([]);
  }
});

const same: [string, string, string][] = [
  ['rz-ax', '=10 0x46', '%vi 0x46'], ['rz-ax', '-D cml6aW4=', '%b64- cml6aW4='], ['rz-ax', '-E rizin', '%b64 rizin'], ['rz-ax', '-a', 'ascii'], ['rz-ax', '-f 6.3+2.1', '% 6.3+2.1'],
  ['rz-ax', '-k 33+3', '%vi 33+3'], ['rz-ax', '-m 1234567890', 'ptd @x:d2029649'], ['rz-ax', '-t 1234567890', 'pt @x:d2029649'],
  ['rz-ax', '-s 434a50', '%x- 434a50'], ['rz-ax', '-u 389289238', '%u 389289238'], ['rz-ax', '-x linux', '%h linux'], ['rz-ax', '-o 162 172', 'ps @x:727a'],
  ['rz-bin', '-A', 'iA'], ['rz-bin', '-c', 'ic'], ['rz-bin', '-e', 'ie'], ['rz-bin', '-ee', 'iee'], ['rz-bin', '-E', 'iE'], ['rz-bin', '-i', 'ii'], ['rz-bin', '-l', 'il'], ['rz-bin', '-M', 'iM'],
  ['rz-bin', '-R', 'ir'], ['rz-bin', '-s', 'is'], ['rz-bin', '-S', 'iS'], ['rz-bin', '-SS', 'iSS'], ['rz-bin', '-K md5 -S', 'iS md5'], ['rz-bin', '-w', 'iw'], ['rz-bin', '-z', 'iz'], ['rz-bin', '-Z', 'iZ'],
  ['rz-bin', '-D c++ _Z3foov', 'iD c++ _Z3foov'],
  ['rz-asm', '-d 90c3', 'pad 90c3'], ['rz-asm', '-w nop', 'aod nop'], ['rz-asm', '-o 0x100 -d ebfe', 'pad ebfe @ 0x100'], ['rz-asm', '-a arm -b 32 nop', 'pa nop @a:arm:32'],
  ['rz-asm', '-a arm -b 16 -c cortexm -d eff30880', 'pad eff30880 @a:arm:16 @e:asm.cpu=cortexm'],
  ['rz-asm', '-e -a arm -b 32 -d e12fff1e', 'pad e12fff1e @a:arm:32 @e:cfg.bigendian=true'],
  ['rz-hash', '-qq -a md5 -s abc', 'ph md5 @s:abc'], ['rz-hash', '-qq -a md5 -x 616263', 'ph md5 @x:616263'], ['rz-hash', '-qq -a md5 -S s:seed -s abc', 'ph md5 @x:61626373656564'],
  ['rz-hash', '-qq -i 1 -a md5 -s abc', 'ph md5 @x:900150983cd24fb0d6963f7d28e17f72'],
];

parity('where both print the same, the command answers what the program does', async () => {
  const session = await startSession(undefined, true);
  await session.open({ name: 'functions.elf', data: fixture('functions.elf') }, { enableCache: false, analysisDepth: 0 });
  // the engine draws empty tables and uses the locale's line character.
  const plain = (text: string) => stripAnsi(text).replaceAll('―', '-').split('\n').map(line => line.trimEnd()).filter(line => line && !/^\[[A-Z][\w ]*\]$/.test(line)).join('\n').replace(/(?:^|\n).+\n-+$/, '');
  for (const [tool, typed, command] of same) {
    const args = typed.split(' ');
    const named = optionAnswers(tool, typed).join(' ');
    expect(named, `${tool} ${typed}`).toContain('`' + command + '`');
    const { output, error } = await session.executeCommandDetailed(command);
    expect(error, command).toBeUndefined();
    expect(plain(output), `${tool} ${typed}`).toBe(plain(answer(tool, tool === 'rz-bin' && !typed.startsWith('-D') ? [...args, join(fixtures!, 'functions.elf')] : args)));
  }
}, 120_000);
