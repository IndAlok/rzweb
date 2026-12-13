import { describe, expect, it } from 'vitest';
import { joinHeaders, type HeaderFile } from '../../../../mcp/src/headerText';

const file = (name: string, ...lines: string[]): HeaderFile => ({ name, text: lines.join('\n') });
const code = (...files: HeaderFile[]) => joinHeaders(files).source.split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('/*'));

const point = file('point.h', '#ifndef POINT_H', '#define POINT_H', '#ifdef __cplusplus', 'extern "C" {', '#endif', '#define COUNT 4',
  '#if 0', 'broken [', '#else', 'struct point { int x; };', '#endif', '#endif');
const shape = file('shape.h', '#pragma once', '#include <stdint.h>', '#include "sub/point.h"', '#define SIZE (COUNT * \\', '  2) // twice',
  '#define API', 'API int area(struct point *all, char name[SIZE]);');

describe('joined c headers', () => {
  it('replaces includes, guards and defines with plain declarations', () => {
    const expected = ['struct point { int x; };', 'int area(struct point *all, char name[(4 *    2)]);'];
    expect(code(shape, point)).toEqual(expected);
    expect(code(point, shape)).toEqual(expected);
    expect(code(file('main.h', '#include "point.h"', '#include "point.h"', '#include "shape.h"', '#include "shape.h"'), shape, point)).toEqual(expected);
    expect(joinHeaders([shape, point]).leftOut).toEqual(['<stdint.h> (shape.h:2)']);
  });

  it('knows the file and the line of every joined line', () => {
    const { source, places } = joinHeaders([shape, point]);
    const lines = source.split('\n');
    expect(places).toHaveLength(lines.length);
    expect(places[lines.findIndex(line => line.includes('int x'))]).toBe('point.h:10');
    expect(places[lines.findIndex(line => line.includes('area'))]).toBe('shape.h:7');
  });

  it('keeps quoted text and follows conditions, also after an undef', () => {
    expect(code(file('a.h', '#define A 1', "enum { B = 'A', C = A }; /* A */ // A", '#if defined(A) // yes', 'int on(void);', '#elif 1', 'int no(void);', '#endif',
      '#undef A', '#ifdef A', 'int no(void);', '#elif !defined A', 'int off(void);', '#endif'))).toEqual(["enum { B = 'A', C = 1 };", 'int on(void);', 'int off(void);']);
    expect(code(file('a.h', '#define A B', '#define B A', 'int A;'))).toEqual(['int A;']);
    expect(code(file('a.h', '# 1 "a.c"', '#line 3', 'int a;\r', '#pragma once\r', 'int b;'))).toEqual(['int a;', 'int b;']);
  });

  it.each([
    ['/* '.repeat(60_000), 'comment'], ['"' + '\\"'.repeat(60_000), 'text'], ['int a __attribute__(('.repeat(20_000), 'list'],
    ['#pragma' + ' '.repeat(60_000) + 'once', 'blanks'],
  ])('reads a part without an end once: %#', text => {
    const { source } = joinHeaders([file('a.h', text)]);
    expect(source).toBe(text.startsWith('#') ? '' : text);
  });

  it.each<[string, ...HeaderFile[]]>([
    ['a.h:2: RzWeb does not know _WIN32', file('a.h', 'int a;', '#ifdef _WIN32', '#endif')],
    ['a.h:1: RzWeb does not know this condition', file('a.h', '#ifdef')],
    ['a.h:1: RzWeb does not know ' + 'A'.repeat(200) + '\u2026. Keep', file('a.h', '#ifdef ' + 'A'.repeat(5000))],
    ['a.h:1: RzWeb cannot work out #if ' + '1 '.repeat(100) + '\u2026. Keep', file('a.h', '#if ' + '1 '.repeat(5000))],
    ['a.h:2: ' + 'A'.repeat(200) + '\u2026 takes arguments', file('a.h', `#define ${'A'.repeat(5000)}(x) x`, `int a[${'A'.repeat(5000)}(1)];`)],
    ['a.h:1: RzWeb cannot work out #if __STDC_VERSION__ >= 201112L', file('a.h', '#if __STDC_VERSION__ >= 201112L', '#endif')],
    ['a.h:2: MAX takes arguments', file('a.h', '#define MAX(a, b) a', 'char x[MAX(1, 2)];')],
    ['a.h:1: RzWeb cannot apply #pragma pack(push, 1)', file('a.h', '#pragma pack(push, 1)')],
    ['a.h:1: RzWeb cannot apply #error no', file('a.h', '#error no')],
    ['a.h:2: Rizin ignores packed', file('a.h', '#define PACKED __attribute__((packed))', 'struct a { char c; int x; } PACKED;')],
    ['a.h:1: Rizin ignores _Alignas', file('a.h', 'struct a { _Alignas(16) int x; };')],
    ['a.h:1: #else has no #if', file('a.h', '#else')],
    ['a.h:2: This condition has no #endif', file('a.h', 'int a;', '#if 1', 'int b;')],
    ['a.h:1: The headers include each other without an end', file('a.h', '#include "b.h"'), file('b.h', '#include "a.h"')],
    ['Choose these files too, or leave out their #include: b.h (a.h:1), <c.h', file('a.h', '#include "b.h"', '#include <c.h', '#ifdef FROM_B', '#endif')],
    ['RzWeb cannot apply #' + 'n'.repeat(199) + '\u2026.', file('a.h', '#' + 'n'.repeat(8000))],
    ['#include: ' + 'n'.repeat(200) + '\u2026 (a.h:1)', file('a.h', `#include "${'n'.repeat(4000)}"`)],
    ['b.h (a.h:20) and 5 more.', file('a.h', ...Array.from({ length: 25 }, () => '#include "b.h"'))],
    ['Choose these files too, or leave out their #include: b.h (a.h:1)', file('a.h', '#include "b.h"'), file('x/b.h'), file('y/b.h')],
    ['Two of the files have the same name', file('a.h'), file('a.h')],
    ['The headers grow too large', file('a.h', ...Array.from({ length: 40 }, (_, i) => `#define A${i} A${i + 1} A${i + 1}`), 'int A0;')],
  ])('refuses with a place: %s', (message, ...files) => {
    expect(() => joinHeaders(files)).toThrow(message);
  });
});
