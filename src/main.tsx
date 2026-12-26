import './lib/compat';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from 'react-error-boundary';

import { ThemeProvider, ToastProvider } from '@/providers';
import HomePage from '@/pages/HomePage';
import { CurrentPage } from '@/components/CurrentPage';
import { ErrorFallback } from '@/components/ErrorFallback';
import { noteFailure } from '@/lib/failures';
import { watchInstall, watchUpdate } from '@/lib/installed';
import { watchKeys } from '@/lib/keys';
import { watchMemory } from '@/lib/memory';
import { startRouter } from '@/lib/router';
import { watchHeight } from '@/lib/screens';
import { watchTranslation } from '@/lib/translation';

// one sheet for the whole page. a view whose own sheet did not load would open without it and say nothing.
import '@xterm/xterm/css/xterm.css';
import './index.css';

startRouter({
  '/': { Page: HomePage },
  '/analyze': { load: async () => (await import('@/pages/AnalysisPage')).default },
});

const container = document.getElementById('root');
if (!container) throw new Error('Root element not found');

watchKeys();
watchTranslation();
watchInstall();
watchUpdate();
watchHeight();
// safari 14 to 18 refuse a font that a sheet asks for after the offline copy took over the open page.
document.fonts.forEach(face => void face.load().catch(() => undefined));
watchMemory();
createRoot(container).render(
  <ErrorBoundary FallbackComponent={ErrorFallback} onError={error => noteFailure('page', error)}>
    <ThemeProvider>
      <ToastProvider>
        <CurrentPage />
      </ToastProvider>
    </ThemeProvider>
  </ErrorBoundary>
);
