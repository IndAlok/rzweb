import { lazy, useState, type ComponentType } from 'react';
import { ErrorBoundary, type FallbackProps } from 'react-error-boundary';
import { noteFailure } from '@/lib/failures';
import { Button } from './Button';
import { Dialog, DialogPanel } from './Dialog';

function ViewError({ error, resetErrorBoundary, close }: FallbackProps & { close?: () => void }) {
  const title = 'Could not open this view';
  const reason = error instanceof Error ? error.message : String(error);
  const advice = 'The rest of the workspace is still open. Try again. If that fails, save your work and reload the page.';
  const retry = <Button onClick={resetErrorBoundary}>Try again</Button>;
  if (close) return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogPanel width="sm" title={title} text={reason} actions={<><Button variant="outline" onClick={close}>Close</Button>{retry}</>}>
        <p role="alert">{advice}</p>
      </DialogPanel>
    </Dialog>
  );
  return (
    <div role="alert" className="grid max-w-prose justify-items-start gap-2 p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="text-ink-2 [overflow-wrap:anywhere]">{reason}</p>
      <p className="mb-1">{advice}</p>
      {retry}
    </div>
  );
}

// a view that fails to load must not take the open tabs down with it. what was loaded before shows at once.
export function lazyView<P extends object>(fetch: () => Promise<ComponentType<P>>) {
  let loaded: ComponentType<P> | undefined;
  const load = async () => loaded = await fetch();
  const attempt = (): ComponentType<P> => lazy(async () => ({ default: await load() }));
  // react keeps a rejected import, so a shown failure prepares a fresh one.
  let next = attempt();
  function LazyView(props: P & { close?: () => void }) {
    const [View, setView] = useState(() => loaded ?? next);
    return (
      <ErrorBoundary onError={error => { noteFailure('view', error); next = attempt(); }} onReset={() => setView(() => next)}
        fallbackRender={(failure) => <ViewError {...failure} close={props.close} />}>
        <View {...props} />
      </ErrorBoundary>
    );
  }
  return Object.assign(LazyView, { load });
}
