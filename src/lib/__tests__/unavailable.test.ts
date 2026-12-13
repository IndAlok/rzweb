import { describe, expect, it } from 'vitest';
import { answerNote } from '../../../mcp/src/commandHelp';
import { whyUnavailable, unavailableIn } from '../../../mcp/src/unavailable';

describe('commands that a browser cannot run', () => {
  it.each(['!ls', '!!ls~txt', '#!python', 'R', 'R+ localhost:80', 'Rh', '%i name', '%_ hello', '?**', '?***', '?**e', 'ee asm.arch', '.-', '.. s.rz', '<a',
    'dr', 'dr rax=5', 'drr', 'dc', 'dcu main', 'dso', 'dsu main', 'dm', 'dmhg', 'dp', 'dk 9', 'dbt', 'dbt=', 'ddl', 'dx 90', 'pi 1; dc', '3dc', 'de r reg rax', 'des 1',
    'abll', 'pi 1 | cat', 'pi 3~..', 'pi 3~...', 'pdj 1~{}..', 'pdj 1~{:..', 'pdj 1~{:...', 'pi 1 @@t', 'pi 1 @@dbta', 'pi 1 @@dm', 'pi 1 @@@dm', 'rizin -h', 'rz-ax 10', '!rz-bin -I a'])('%s is refused with another way', command => {
    expect(unavailableIn(command)).toMatch(/\.$/);
  });

  it.each(['db @ main', 'dbte', 'dbts', 'dbl', 'dkn 9', 'dll', 'drT', 'drR', 'dmi.', 'dexs', 'date', 'diff a b', 'dc?', 'dr?', '!?', 'R?', '%? ', '%= 5', '%btw 1 2 3',
    'e asm.arch=x86', 'ec', 'el', '.(say)', '. s.rz', '...', '.', 'pi 1 |H', 'pi 1 |.', 'pi 1 |', 'pi 3~:1..2', 'i~:-2..', 'i~:2..', 'echo "a | b"', 'echo "!ls"', '# dc', 'pd 1 # !ls',
    'dcz', 'drz rax', 'Rx', 'dmx 4', 'dsz', 'dpz', 'wx 90', 's main', '?*~hash', 'dt+ 1', 'dtl', 'ds', 'ds 3', 'pi 1 @@f:t', 'pi 1 @@is', 'pi 1 @ t',
    'constructor', '__proto__ 1'])('%s runs', command => {
    expect(unavailableIn(command)).toBeUndefined();
  });

  it('names a command in the lists', () => {
    expect(whyUnavailable('dcu')).toContain('`aecu <address>`');
    expect(whyUnavailable('pd')).toBeUndefined();
    expect(unavailableIn('!rz-hash -a md5 a')).toContain('`ph sha256 @! 16`');
  });
});

it('a name that counted as 0 is told in every way to calculate', () => {
  const zero = 'int32   0\nhex     0x0\n';
  for (const [line, output] of [['%v nosuch', '0x0\n'], ['% nosuch', zero]]) expect(answerNote(() => ({}), line, output), line).toContain('does not exist');
  for (const line of ['% 0', '% 1-1']) expect(answerNote(() => ({}), line, zero), line).toBeUndefined();
});
