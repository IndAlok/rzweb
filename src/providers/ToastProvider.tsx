import type { ReactNode } from 'react';
import { Questions } from '@/components/ui';
import { Notices } from '@/components/ui/Notices';

export function ToastProvider({ children }: { children: ReactNode }) {
  // its keys come before those of the page.
  return <><Notices />{children}<Questions /></>;
}
