import type { ReactNode } from 'react';
import { Questions } from '@/components/ui';
import { Notices } from '@/components/ui/Notices';

export function ToastProvider({ children }: { children: ReactNode }) {
  return <>{children}<Questions /><Notices /></>;
}
