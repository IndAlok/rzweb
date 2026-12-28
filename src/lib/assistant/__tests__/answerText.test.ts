import { expect, it } from 'vitest';
import { placesOf, readAnswer } from '../answerText';

const known = { named: (name: string) => ({ main: '0x1000', 'sym.check_key': '0x2000', read: '0x3000' })[name], has: (address: string) => address === '0x1000' };
const parts = (text: string) => readAnswer(text, known).flatMap(block => 'parts' in block ? block.parts : []);

it('leads from addresses and names into the program, not from plain words or numbers', () => {
  expect(parts('main() calls sym.check_key at 0x1000, it can read 0x20 bytes.')).toEqual([
    { text: 'main()', to: '0x1000' }, { text: ' calls ' }, { text: 'sym.check_key', to: '0x2000' }, { text: ' at ' }, { text: '0x1000', to: '0x1000' }, { text: ', it can read 0x20 bytes.' },
  ]);
  expect(parts('`read` and `eax` in **bold**')).toEqual([{ text: 'read', to: '0x3000' }, { text: ' and ' }, { code: 'eax' }, { text: ' in ' }, { strong: 'bold' }]);
});

it('reads paragraphs, headings, lists and code, also when the end is missing', () => {
  expect(readAnswer('# What\none\ntwo\n\n- a\n- b\n1. c\n```c\nint x;\n\ny', known)).toEqual([
    { kind: 'head', parts: [{ text: 'What' }] }, { kind: 'text', parts: [{ text: 'one\ntwo' }] },
    { kind: 'list', from: null, items: [[{ text: 'a' }], [{ text: 'b' }]] }, { kind: 'list', from: 1, items: [[{ text: 'c' }]] }, { kind: 'code', text: 'int x;\n\ny' },
  ]);
});

it('reads a table, and a numbered list that goes on after a code block', () => {
  expect(readAnswer('so:\n| name | why |\n|:--|---|\n| `main` | a \\| `b|c` |\n| | x |\nend\n1. a\n```\nb\n```\n2. c\na | b', known)).toEqual([
    { kind: 'text', parts: [{ text: 'so:' }] },
    { kind: 'table', head: [[{ text: 'name' }], [{ text: 'why' }]], rows: [[[{ text: 'main', to: '0x1000' }], [{ text: 'a | ' }, { code: 'b|c' }]], [[], [{ text: 'x' }]]] },
    { kind: 'text', parts: [{ text: 'end' }] },
    { kind: 'list', from: 1, items: [[{ text: 'a' }]] }, { kind: 'code', text: 'b' }, { kind: 'list', from: 2, items: [[{ text: 'c' }]] },
    { kind: 'text', parts: [{ text: 'a | b' }] },
  ]);
});

it('makes nothing of a link or a picture', () => {
  const text = '![x](https://evil.example/?a=1) <img src=x> [y](javascript:1)';
  expect(parts(text)).toEqual([{ text }]);
});

it('knows the functions by their short names too, unless two share one, and only addresses of the program', () => {
  const { named, has } = placesOf({
    functions: [{ offset: 0x1000, name: 'sym.main' }, { offset: 0x2000, name: 'sym.a.init' }, { offset: 0x3000, name: 'sym.b.init' }],
    sections: [{ vaddr: 0x8000, vsize: 0x10 }], offsetOf: at => at === 0x1000 ? 0 : null,
  });
  expect([named('sym.main'), named('main'), named('sym.a.init'), named('init'), named('gone')]).toEqual([0x1000, 0x1000, 0x2000, undefined, undefined]);
  expect([has('0x1000'), has('0x800f'), has('0x8010'), has('0x20')]).toEqual([true, true, false, false]);
});
