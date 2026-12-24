import { createRoot } from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from 'react-error-boundary';

import { ThemeProvider, ToastProvider } from '@/providers';
import { TooltipProvider } from '@/components/ui';
import HomePage from '@/pages/HomePage';
import { ErrorFallback, RouteError } from '@/components/ErrorFallback';
import { noteFailure } from '@/lib/failures';

import './index.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      gcTime: 1000 * 60 * 30,
      retry: 1,
    },
  },
});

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

createRoot(container).render(
  <ErrorBoundary FallbackComponent={ErrorFallback} onError={error => noteFailure('page', error)}>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="rizin-dark">
        <TooltipProvider>
          <ToastProvider>
            <RouterProvider router={router} />
          </ToastProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);
