import { expect, onTestFinished } from 'vitest';
import type { FunctionLike } from '../analysisModel';
import { codeInstead } from '../startPlace';
import { fixture, startSession, withEngine } from './engine';

withEngine('shows code of a file whose start is not in memory, and leaves every other start', async () => {
  const session = await startSession();
  onTestFinished(() => session.close());
  const opened = async (name: string, analyze: boolean) => {
    await session.open({ name, data: fixture(name) }, { deferAnalysis: true, enableCache: false });
    const start = session.getCurrentAddress();
    if (analyze) await session.startAnalysisJob();
    const { info, functions } = session.analysis!;
    return { start, maps: (info as Record<string, unknown>).maps as unknown[], functions: functions as FunctionLike[] };
  };
  const { start, maps, functions } = await opened('machintel.o', true);
  expect(functions.length).toBeGreaterThan(0);
  const at = codeInstead(start, maps, functions);
  expect(at).toBe((functions.find(({ name }) => name === 'main') ?? functions[0]).offset);
  const [first, ...others] = functions.filter(({ name }) => name !== 'main');
  expect(codeInstead(start, maps, [{ name: 'main', offset: start }, first, ...others])).toBe(first.offset);
  // before analysis there is only the memory.
  expect(codeInstead(start, maps, [])).toBe('0x0');
  expect(codeInstead(start, [], [])).toBeNull();
  for (const name of ['tiny', 'debug-pie', 'intel.o', 'windows.obj', 'pe64.exe']) {
    const other = await opened(name, false);
    expect([name, codeInstead(other.start, other.maps, other.functions)]).toEqual([name, null]);
  }
});
