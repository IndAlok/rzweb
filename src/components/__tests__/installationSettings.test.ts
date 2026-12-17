import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it('links the license texts next to the engine that the build pins', async () => {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_RIZIN_MANIFEST_SHA256', 'a'.repeat(64));
  const links = async (base: string) => {
    vi.stubEnv('VITE_WASM_BASE_URL', base);
    vi.resetModules();
    const { InstallationSettings } = await import('../ui/InstallationSettings');
    const html = renderToStaticMarkup(createElement(InstallationSettings, { versions: [], onChange() {} }));
    return [...html.matchAll(/href="([^"]+)"/g)].map(([, href]) => href);
  };
  for (const base of ['https://engine.test/dist', 'https://engine.test/dist/'])
    expect(await links(base)).toEqual(['/licenses.txt', 'https://engine.test/dist/LICENSES.txt']);
  expect(await links('')).toEqual(['/licenses.txt']);
});
