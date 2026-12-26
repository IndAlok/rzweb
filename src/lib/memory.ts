import { noteFailure } from './failures';
import { toast } from './toast';

// what ran out of memory often cannot even fail: firefox drops its promise, and a view would load for ever.
export function watchMemory() {
  window.addEventListener('error', ({ message, error }) => {
    if (!/out of memory|allocation failed/i.test(message + ' ' + error)) return;
    noteFailure('page', message);
    toast.error('This page has no memory left', {
      id: 'memory',
      project: null,
      description: 'What you see may be incomplete. Saved work is kept. Reload the page, then open fewer files or a smaller one.',
    });
  });
}
