import { expect, it, vi } from 'vitest';
import { RizinInstance, type RizinNotice } from '../rizin';
import { noteFailure, problemReport } from '../problemReport';
import { toast } from '../toast';
import { useTabStore, useUIStore } from '@/stores';

const secrets = ['quarterly-report.exe', '0x401234', '/work/', 'sym.secret'];

function failingWorker(notice?: RizinNotice) {
  const worker = new EventTarget() as Worker;
  worker.terminate = () => {};
  worker.postMessage = (request: { id: number }) => queueMicrotask(() => {
    if (notice) worker.dispatchEvent(new MessageEvent('message', { data: { event: 'notice', notice } }));
    worker.dispatchEvent(new MessageEvent('message', { data: { id: request.id, ok: false, error: 'Cannot read quarterly-report.exe at 0x401234' } }));
  });
  return worker;
}

it('lists what failed and keeps names and addresses out until they are asked for', async () => {
  useTabStore.getState().openTab({ id: 'a', name: 'quarterly-report.exe', data: new Uint8Array(3), tab: {}, size: 3, loadedAt: 0 });
  useUIStore.setState({ currentAddress: '0x401234' });
  const rizin = new RizinInstance(failingWorker({ id: 'n', severity: 'error', code: 'native-command-failed', message: 'pdf @ sym.secret' }));
  await expect(rizin.executeCommand('pdf @ sym.secret')).rejects.toThrow();
  const crashed = failingWorker();
  const dead = new RizinInstance(crashed);
  crashed.dispatchEvent(new Event('error'));
  expect(dead.closed).toBe(true);
  noteFailure('page', new TypeError('cannot draw /work/quarterly-report.exe'));

  const plain = await problemReport(false);
  expect(plain.failures.map(row => row.call)).toEqual(['native-command-failed', 'executeCommand', 'worker', 'page']);
  expect(plain).toMatchObject({ engine: { version: expect.any(String) }, page: { isolated: false }, settings: { analysisDepth: 2 }, openFiles: 1 });
  for (const word of secrets) expect(JSON.stringify(plain)).not.toContain(word);

  const full = await problemReport(true);
  for (const word of secrets) expect(JSON.stringify(full)).toContain(word);
  expect(full.open).toEqual({ file: 'quarterly-report.exe', bytes: 3, address: '0x401234' });
});

it('has what the page has said, once, with the words only on request', async () => {
  toast.error('Not reloaded', { description: 'quarterly-report.exe is gone' });
  noteFailure('getSections', 'no answer for quarterly-report.exe');
  toast.error('Sections not read', { description: 'no answer for quarterly-report.exe.' });
  toast.success('Copied');
  const last = async (details: boolean) => (await problemReport(details)).failures.slice(-2).map(({ at: _, ...row }) => row);
  expect(await last(true)).toEqual([{ call: 'message', message: 'Not reloaded quarterly-report.exe is gone' }, { call: 'getSections', message: 'no answer for quarterly-report.exe' }]);
  expect(await last(false)).toEqual([{ call: 'message' }, { call: 'getSections' }]);
});

it('keeps the last twenty failures and works without storage', async () => {
  vi.stubGlobal('navigator', { userAgent: 'test', storage: { estimate: () => Promise.reject(new Error('denied')) } });
  for (let i = 0; i < 30; i++) noteFailure('call' + i, 'x');
  const { failures, storage } = await problemReport(false);
  expect([failures.length, failures[0].call, failures[19].call, storage]).toEqual([20, 'call10', 'call29', undefined]);
  vi.unstubAllGlobals();
});
