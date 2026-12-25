import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

const folder = resolve(import.meta.dirname, '../../../docs/port');
// the public branch does not have the folder.
const present = existsSync(folder);
const rows = (present ? readFileSync(resolve(folder, 'findings.md'), 'utf8') : '').split('\n').filter(line => /^\| P\d-\d\d \|/.test(line))
  .map(line => line.split(' | '))
  .map(cells => ({ id: cells[0].slice(2), tests: cells[3]?.replace(/ \|$/, '').split('<br>') ?? [] }));

it.skipIf(!present)('lists every finding once', () => {
  const ids = (priority: string, count: number) => Array.from({ length: count }, (_, i) => priority + String(i + 1).padStart(2, '0'));
  expect(rows.map(row => row.id).sort()).toEqual([...ids('P0-', 17), ...ids('P1-', 10)]);
});

it.for(rows)('$id names tests that exist', ({ tests }) => {
  const here = tests.filter(test => !test.startsWith('`rzwasi/'));
  expect(here).not.toEqual([]);
  for (const test of here) {
    const [, file, title] = /^\[[^\]]+\]\(([^)]+)\) (.+)$/.exec(test) ?? [];
    expect(title, test).toBeTruthy();
    const source = readFileSync(resolve(folder, file), 'utf8');
    // the offline suites log a finished part with "OK" behind its name.
    expect(["'", '"', '`'].some(quote => source.includes(quote + title + quote) || source.includes(quote + title + ' OK' + quote)), test).toBe(true);
  }
});
