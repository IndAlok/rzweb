import { expect, it } from 'vitest';
import { syntaxHint } from '../../../mcp/src/syntax';

it.each([
  ['? 5', '`% 1+1`'], ['"pi 1"', 'without them'], ['echo "a', 'not closed'], ['pi `echo 2', '` is not closed'], ['(a; pi 1', 'bracket'], ['`pi 1`', 'cannot begin'],
  ['pi 1 @@ sym*', '`@@f:sym*`'], ['pi 1 @@@s', '`@@@=main 16`'], ['pi 1 @@h', '`@@?`'], ['pi 1 @', 'behind @'], ['x 4@main', 'space before @'], ['pi 1 >', 'behind >'],
  ['0x400200', '`s 0x1000`'], ['0pi 1', 'how often'], ['(foo 2)', '`.(name)`'], ['pi 1 ~', 'behind ~'],
])('%s', (line, hint) => {
  expect(syntaxHint(line)).toContain(hint);
});

it.each([['#?', 'comment'], ['pi 1 @@@?', '`@@?`'], ['$x?', '`$?`'], ['nosuch?', '`?*~word`'], ['pi 1 @@s:main main+4', 'a step']])('%s fails', (line, hint) => {
  expect(syntaxHint(line, 'core: Error while executing command: ' + line)).toContain(hint);
  expect(syntaxHint(line, 'core: Cannot open file')).toBeUndefined();
});

it('a comparison that was read as a file says so', () => {
  expect(syntaxHint('%if 5>3', 'Wrong number of arguments passed to `%if`, see its help with `%if?`')).toContain('in quotes');
});

it('a name without a command leads to the search', () => {
  expect(syntaxHint('disassemble', "Command 'disassemble' does not exist.")).toBe('`?*~disassemble` searches the help.');
});

it('says nothing about a line without a known mistake', () => {
  for (const line of ['pd 3 @ main', 'echo "x@y"', "echo '(' ; pi 1", 'pi 1 @@=main']) expect(syntaxHint(line) ?? '', line).not.toContain('not closed');
  expect(syntaxHint('pd 3 @ main')).toBeUndefined();
});
