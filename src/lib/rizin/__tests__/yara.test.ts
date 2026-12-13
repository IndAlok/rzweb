import { expect, test } from 'vitest';
import { rulesIn, searchRules } from '../../../../mcp/src/yara';

const bytes = (text: string) => new TextEncoder().encode(text);

test('the rules of a file are counted without those in comments, texts and expressions', () => {
  expect(rulesIn(bytes('/* rule a { */ rule b { strings: $x = "rule c {" $y = /"rule d/ $z = /rule e\\/ rule f/ condition: any of them } // rule g\nprivate rule h : tag { condition: true }')))
    .toEqual(['b', 'h']);
  expect(rulesIn(bytes('rule a { strings: $x = "no end\n condition: $x } rule b { condition: true }'))).toEqual(['a', 'b']);
});

test.each([['quotes', '\\"', ''], ['a text', 'a', '"'], ['an expression', '\\/', '/a']])('a rule file full of %s is read at once', (_name, unit, start) => {
  const started = performance.now();
  expect(rulesIn(bytes(start + unit.repeat(10_000_000) + '\nrule last { condition: true }'))).toEqual(['last']);
  expect(performance.now() - started).toBeLessThan(10_000);
}, 30_000);

test('a match belongs to the rule with the longest name that fits', () => {
  const rows = ['a_b_c_10', 'a_b_20', 'a_30', 'other_x_40'].map((end, i) => ({ name: 'yara.match.va.' + end, offset: i, size: 1 }));
  const data = bytes('rule a { condition: true } rule a_b { condition: true }');
  const { matches } = searchRules(command => command === 'yaraMj' ? JSON.stringify(rows) : '', () => ({ output: '', log: '' }), '/rules', [{ path: 'x.yar', data }], 'x.yar');
  expect(matches.map(({ rule, string }) => [rule, string])).toEqual([['a_b', 'c'], ['a_b', undefined], ['a', undefined], ['other_x', undefined]]);
});

test('of what thousands of rules say the first part is shown, and that there is more', () => {
  const many = (level: string) => Array.from({ length: 1020 }, (_, i) => `${level}: YARA: /rules/x.yar:${i + 1}: odd`).join('\n');
  const search = (output: string, log: string) => searchRules(command => command === 'yaraMj' ? '[]' : '', () => ({ output, log }), '/rules', [{ path: 'x.yar', data: bytes('rule a { condition: true }') }], 'x.yar');
  const { said, warnings } = search('x'.repeat(20_000_000) + '\n1 matches (check yaraM)\n', many('WARNING'));
  expect(said).toBe('x'.repeat(65536) + '\nThe rest of what the rules printed is left out.');
  expect(warnings).toHaveLength(21);
  expect(warnings!.slice(19)).toEqual(['x.yar:20: odd', '1,000 more like these']);
  expect(() => search('', many('ERROR'))).toThrow(/^Yara cannot use x\.yar\. x\.yar:1: odd\. .*x\.yar:20: odd\. 1,000 more like these$/);
  expect(search('hi\n0 matches (check yaraM)\n', '')).toEqual({ changed: false, matches: [], said: 'hi' });
});
