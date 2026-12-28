import { noteFailure } from './failures';
import { toast } from './toast';

// out of memory can be silent: firefox drops the promise and a view loads forever.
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
