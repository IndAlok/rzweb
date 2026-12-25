import './lib/compat';
import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { ErrorBoundary } from 'react-error-boundary';

import { ThemeProvider, ToastProvider } from '@/providers';
import HomePage from '@/pages/HomePage';
import { ErrorFallback, RouteError } from '@/components/ErrorFallback';
import { noteFailure } from '@/lib/failures';
import { watchInstall } from '@/lib/installed';
import { watchKeys } from '@/lib/keys';
import { watchTranslation } from '@/lib/translation';

// one sheet for the whole page. a view whose own sheet did not load would open without it and say nothing.
import '@xterm/xterm/css/xterm.css';
import './index.css';

// the router shows its own page for a route without one, so nothing would reach the boundary below.
const errorElement = <RouteError />;

const router = createBrowserRouter([
  {
    path: '/',
    element: <HomePage />,
    errorElement,
  },
  {
    path: '/analyze',
    errorElement,
    lazy: async () => ({ Component: (await import('@/pages/AnalysisPage')).default }),
  },
], { basename: import.meta.env.BASE_URL });

const container = document.getElementById('root');
if (!container) throw new Error('Root element not found');

watchKeys();
watchTranslation();
watchInstall();
createRoot(container).render(
  <ErrorBoundary FallbackComponent={ErrorFallback} onError={error => noteFailure('page', error)}>
    <ThemeProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </ThemeProvider>
  </ErrorBoundary>
);
