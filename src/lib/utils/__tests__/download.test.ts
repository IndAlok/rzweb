import { afterEach, expect, it, vi } from 'vitest';
import { downloadBytes } from '../download';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('a saved file has its real ending at the end of its name', () => {
  vi.useFakeTimers();
  const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
  vi.stubGlobal('document', { createElement: () => link, body: { appendChild: vi.fn() } });
  downloadBytes(new Uint8Array(1), 'report\u202efdp.exe');
  expect(link.download).toBe('reportfdp.exe');
  expect(link.click).toHaveBeenCalledOnce();
  downloadBytes(new Uint8Array(1), 'n'.repeat(255) + '.rzwebprj');
  expect(link.download).toBe('n'.repeat(255) + '.rzwebprj');
});
