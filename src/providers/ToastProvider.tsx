import type { ReactNode } from 'react';
import { Questions } from '@/components/ui';
import { Notices } from '@/components/ui/Notices';

export function ToastProvider({ children }: { children: ReactNode }) {
  // notices go first so their keys win over the page's.
  return <><Notices />{children}<Questions /></>;
}
