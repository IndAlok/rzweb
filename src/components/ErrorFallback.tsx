import { useEffect } from 'react';
import type { FallbackProps } from 'react-error-boundary';
import { isRouteErrorResponse, useRouteError } from 'react-router-dom';
import { Button } from '@/components/ui';
import { ProblemReport } from '@/components/ui/ProblemReport';
import { noteFailure } from '@/lib/failures';
import { OfflineRecoveryLink } from './OfflineRecoveryLink';

interface Failure extends FallbackProps {
  title?: string;
  advice?: string;
  retry?: string;
}

export function ErrorFallback({ error, resetErrorBoundary, title = 'Something went wrong', advice, retry = 'Try again' }: Failure) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-center">
      <div className="max-w-md space-y-4">
        <h1 className="text-2xl font-bold text-destructive">
          {title}
        </h1>
        {advice && <p className="text-sm">{advice}</p>}
        <pre className="overflow-auto rounded bg-card p-4 text-left text-sm text-muted-foreground max-h-48">
          {message}
        </pre>
        <div className="flex gap-2 justify-center">
          <Button onClick={resetErrorBoundary}>
            {retry}
          </Button>
          <Button variant="outline" onClick={() => (window.location.href = import.meta.env.BASE_URL)}>
            Go home
          </Button>
        </div>
        <OfflineRecoveryLink />
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Problem report</summary>
          <div className="mt-2"><ProblemReport /></div>
        </details>
      </div>
    </div>
  );
}

export function RouteError() {
  const error = useRouteError();
  useEffect(() => noteFailure('page', error), [error]);
  return (
    <ErrorFallback error={isRouteErrorResponse(error) ? error.data : error} title="This page could not be opened" retry="Reload"
      advice="Reload the page or go home. A lost connection or a newer version of the app can cause this. Saved projects are kept."
      resetErrorBoundary={() => window.location.reload()} />
  );
}
