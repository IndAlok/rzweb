import './lib/compat';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from 'react-error-boundary';

import { ThemeProvider, ToastProvider } from '@/providers';
import HomePage from '@/pages/HomePage';
import { CurrentPage } from '@/components/CurrentPage';
import { ErrorFallback } from '@/components/ErrorFallback';
import { noteFailure } from '@/lib/failures';
import { watchFieldNames } from '@/lib/fieldNames';
import { watchFileFields } from '@/lib/filePicker';
import { watchInstall, watchUpdate } from '@/lib/installed';
import { watchKeys } from '@/lib/keys';
import { watchMemory } from '@/lib/memory';
import { startRouter } from '@/lib/router';
import { watchHeight } from '@/lib/screens';
import { watchStorage } from '@/lib/standstill';
import { watchTranslation } from '@/lib/translation';

// bundled here, as a view would silently open unstyled if its sheet failed.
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
watchFileFields();
watchFieldNames();
// safari 14 to 18 refuse fonts requested after the offline worker takes over.
document.fonts.forEach(face => void face.load().catch(() => undefined));
watchMemory();
watchStorage();
createRoot(container).render(
  <ErrorBoundary FallbackComponent={ErrorFallback} onError={error => noteFailure('page', error)}>
    <ThemeProvider>
      <ToastProvider>
        <CurrentPage />
      </ToastProvider>
    </ThemeProvider>
  </ErrorBoundary>
);
