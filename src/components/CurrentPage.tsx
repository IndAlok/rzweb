import { ErrorBoundary } from 'react-error-boundary';
import { useWay } from '@/lib/router';
import { RouteError } from './ErrorFallback';

export function CurrentPage() {
  const { path, Page, error } = useWay();
  if (error !== undefined) return <RouteError error={error} />;
  return Page && <ErrorBoundary key={path} FallbackComponent={RouteError}><Page /></ErrorBoundary>;
}
