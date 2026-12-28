import { onStandstill } from './rizin/transaction';
import { toast } from './toast';

// safari may keep a left page's lock until the window closes.
export function watchStorage() {
  onStandstill(still => {
    if (!still) return toast.dismiss('standstill');
    toast.error('The storage of this browser does not answer', {
      id: 'standstill',
      project: null,
      description: 'If nothing moves, close all windows of RzWeb and open it again. Saved work is kept.',
    });
  });
}
