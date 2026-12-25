import type { ReactNode } from 'react';
import type { Address } from '@/lib/rizin/analysisModel';
import { cn } from '@/lib/utils';

// a listing acts on a click by these attributes, so that its rows need no functions of their own.
interface Props {
  // reached with the tab key, in the current row only.
  stop: boolean;
  title: string;
  to?: Address;
  'data-line'?: number;
  'data-open'?: string;
  'data-flags'?: string;
  'data-references'?: string;
  'data-source'?: string;
  className?: string;
  children: ReactNode;
}

export const RowLink = ({ stop, to, className, ...rest }: Props) =>
  <span role="link" tabIndex={stop ? 0 : -1} data-to={to} className={cn('cursor-pointer hover:underline focus-visible:-outline-offset-2', className)} {...rest} />;
