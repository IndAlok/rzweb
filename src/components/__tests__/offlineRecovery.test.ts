import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { ErrorFallback } from '../ErrorFallback';

afterEach(() => { vi.unstubAllEnvs(); });

const link = 'href="/offline-recovery.html"';

it('leads from the error screen of an offline build to the other installed versions', () => {
  const screen = () => renderToStaticMarkup(createElement(ErrorFallback, { error: new Error('broken'), resetErrorBoundary() {} }));
  expect(screen()).not.toContain(link);
  vi.stubEnv('VITE_RZWEB_OFFLINE', '1');
  expect(screen()).toContain(link);
});

it('offers the recovery page when the app does not start', () => {
  for (const [children, shown] of [[0, true], [1, false]] as const) {
    const root = { childElementCount: children, innerHTML: '' };
    const page = { load() {}, timer() {}, delay: 0 };
    runInNewContext(readFileSync('scripts/register-offline.js', 'utf8'), {
      console, URL, navigator: {}, localStorage: { getItem: () => null },
      document: { getElementById: () => root, currentScript: { src: 'https://example.test/register-offline.js' } },
      addEventListener: (_: string, run: () => void) => { page.load = run; },
      setTimeout: (run: () => void, delay: number) => Object.assign(page, { timer: run, delay }),
    });
    page.load();
    page.timer();
    expect(page.delay).toBeGreaterThanOrEqual(10000);
    expect(root.innerHTML.includes(link)).toBe(shown);
  }
});
