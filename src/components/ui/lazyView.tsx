import { lazy, useState, type ComponentType } from 'react';
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary';
import { noteFailure } from '@/lib/failures';
import { Button } from './Button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from './Dialog';

function ViewError({ error, resetErrorBoundary, close }: FallbackProps & { close?: () => void }) {
  const title = 'Could not open this view';
  const reason = error instanceof Error ? error.message : String(error);
  const advice = 'The rest of the workspace is still open. Try again. If that fails, save your work and reload the page.';
  const retry = <Button className="self-center" onClick={resetErrorBoundary}>Try again</Button>;
  if (close) return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-words">{reason}</DialogDescription>
        </DialogHeader>
        <p role="alert" className="text-sm">{advice}</p>
        {retry}
      </DialogContent>
    </Dialog>
  );
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 bg-background p-4 text-center">
      <h2 className="font-semibold">{title}</h2>
      <p className="max-w-md break-words text-sm text-muted-foreground">{reason}</p>
      <p className="max-w-md text-sm">{advice}</p>
      {retry}
    </div>
  );
}

// a view that fails to load must not take the open tabs down with it.
export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>) {
  const attempt = (): ComponentType<P> => lazy(async () => ({ default: await load() }));
  // react keeps a rejected import, so a shown failure prepares a fresh one.
  let next = attempt();
  return function LazyView(props: P & { close?: () => void }) {
    const [View, setView] = useState(() => next);
    return (
      <ErrorBoundary onError={error => { noteFailure('view', error); next = attempt(); }} onReset={() => setView(() => next)}
        fallbackRender={(failure) => <ViewError {...failure} close={props.close} />}>
        <View {...props} />
      </ErrorBoundary>
    );
  };
}
