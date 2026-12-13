import { afterEach, expect, it, vi } from 'vitest';
import type { TestModule, Vitest } from 'vitest/node';
import { LeftOut } from '../../testLeftOut';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const skipped = (fullName: string, note?: string) => ({ fullName, result: () => ({ state: 'skipped', note }) });
function printed(tests: object[], testNamePattern?: RegExp) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const reporter = new LeftOut();
  reporter.onInit({ config: { testNamePattern } } as Vitest);
  reporter.onTestRunEnd([{ relativeModuleId: 'a.test.ts', children: { allTests: () => tests } } as unknown as TestModule]);
  return log.mock.calls.flat().join('\n');
}

it('names what did not run and what is missing for it', () => {
  vi.stubEnv('RZWEB_NATIVE', '');
  vi.stubEnv('RZWEB_WASM_DIR', '/engine');
  const text = printed([skipped('reads a large file', 'this needs node 26'), skipped('one'), skipped('two')]);
  expect(text).toContain('  RZWEB_NATIVE is not set');
  expect(text).not.toContain('RZWEB_WASM_DIR');
  expect(text).toContain('  a.test.ts: reads a large file: this needs node 26');
  expect(text).toContain('  a.test.ts: 2 without a variable above');
});

it('prints nothing when all ran, or when only some were asked for', () => {
  expect(printed([])).toBe('');
  expect(printed([skipped('one')], /two/)).toBe('');
});
