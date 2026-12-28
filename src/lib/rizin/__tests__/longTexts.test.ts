import { expect, it } from 'vitest';
import { literal } from '../../../../mcp/src/command';
import { commandAdvice } from '../../../../mcp/src/commandAdvice';
import { answerNote } from '../../../../mcp/src/commandHelp';
import { kindOf } from '../../../../mcp/src/containers/kind';
import { forEarlier, mendSignatures } from '../../../../mcp/src/earlierProject';
import { readFormats } from '../../../../mcp/src/formatDescriptions';
import { closeGaps } from '../../../../mcp/src/headerText';
import { stringGuesses } from '../../../../mcp/src/stringGuesses';
import { unavailableIn } from '../../../../mcp/src/unavailable';
import { blockText } from '../flowGraph';
import { signatureOf } from '../listingRows';
import { RizinSession } from '../rizinSession';

const long = (piece: string) => piece.repeat(Math.ceil(300_000 / piece.length));
const project = (section: string, ...lines: string[]) => new TextEncoder().encode(['/', 'type=rizin rz-db project', 'version=29', '', section, ...lines, ''].join('\n'));
const earlier = (...types: string[]) => new TextDecoder().decode(forEarlier(project('/core/analysis/types', ...types)).rzdb);
const separator = '\u2028';
const odd = (count: number) => Array.from({ length: count }, (_, i) => i.toString(2).replace(/0/g, '!').replace(/1/g, '?') + '=struct');

const cases: [string, () => unknown, unknown][] = [
  ['a name of backslashes', () => literal(long('\\') + 'a').length, 300_003],
  ['a signature that names itself', () => mendSignatures(project('/core/analysis/callables', long('func.a.arg.0=')), () => null).length > 300_000, true],
  ['a member that is all equals signs', () => earlier(long('struct.a=') + separator).endsWith('=' + separator + '\n'), true],
  ['a type of pointers without an end', () => earlier('typedef.a=int (' + long('*')).includes('typedef.a=void *\n'), true],
  ['many names that become the same', () => earlier(...odd(60_000)).includes('\n__60000=struct\n'), true],
  ['a name that holds the beginning of others', () => earlier(long('struct !') + '!=struct', 'typedef.a=' + long('struct !')).includes('typedef.a=' + long('struct !')), true],
  ['a format without an end', () => (readFormats(command => command === 'pfn' ? long('a "') + '-' : '', '', [], {}) as unknown[]).length, 0],
  ['a header of blanks', () => closeGaps('int a;' + long(' ') + 'int b;').length, 300_013],
  ['a file of empty lines', () => kindOf(new TextEncoder().encode('@a' + long('\n')))?.name, 'Text'],
  ['a label of separators', () => blockText(';-- ' + long(':;  ') + separator, [], new Map()).labels, []],
  ['a signature of blanks', () => signatureOf({ signature: 'f(' + long(' ') + 'a)' } as Parameters<typeof signatureOf>[0]).length, 300_004],
  ['a command after empty lines', () => unavailableIn(long('\n') + 'px'), undefined],
  ['a filter of tildes', () => unavailableIn('px ' + long('~')), undefined],
  ['a word with a line separator behind it', () => unavailableIn(long('0') + separator), undefined],
  ['a command of blanks', () => commandAdvice(() => '', 'px 1' + long(' ') + '\'', { output: '' }, ''), undefined],
  ['a word that ends in a separator', () => answerNote(() => ({}), long('a') + separator, 'x'), undefined],
  ['a text in a section with a long name', () => stringGuesses([{ string: 'жизнь', type: 'utf8', section: long('_') }]), [false]],
  ['a text in a section of relocations with a line end', () => stringGuesses([{ string: 'жизнь', type: 'utf8', section: long('.rela') + '\n' }]), [true]],
  ['a text of full stops', () => stringGuesses([{ string: long('.') + 'é.a', type: 'utf8' }]), [true]],
  ['a script of empty lines', () => RizinSession.prototype['called'].call({} as RizinSession, long('\n') + '-'), []],
];

it.each(cases)('reads %s at once', (_, read, result) => {
  const started = performance.now();
  expect(read()).toEqual(result);
  expect(performance.now() - started).toBeLessThan(2000);
});

it('closes the gaps between the declarations of a header', () => {
  expect(closeGaps('\n\nint a; \n \t\n\n  \nint b;\n\nint c;\n\n\n')).toBe('int a;\n\nint b;\n\nint c;\n');
});
