import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { Busy } from './Busy';

const buttonVariants = cva(
  'relative inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded border border-transparent text-sm disabled:cursor-default disabled:text-ink-3',
  {
    variants: {
      variant: {
        default: 'bg-ink text-sheet enabled:hover:bg-ink-2 enabled:active:bg-ink-3 disabled:border-rule disabled:bg-transparent',
        outline: 'border-edge enabled:hover:bg-line enabled:active:bg-press disabled:border-rule aria-pressed:bg-ink aria-pressed:text-sheet',
        ghost: 'text-ink-2 enabled:hover:bg-line enabled:hover:text-ink enabled:active:bg-press aria-pressed:bg-line aria-pressed:text-ink aria-expanded:bg-line aria-expanded:text-ink',
        link: 'px-0 underline underline-offset-2 enabled:hover:text-ink-2',
        destructive: 'border-danger text-danger enabled:hover:bg-danger enabled:hover:text-sheet disabled:border-rule',
      },
      size: {
        default: 'h-field px-3.5',
        sm: 'h-control px-2.5',
        icon: 'h-field w-field',
        'icon-sm': 'h-control w-control',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, loading = false, children, disabled, onClick, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), loading && 'pointer-events-none border-rule bg-transparent text-ink-3', className)}
        // a disabled one would lose the focus, and in a dialog the next tab key would lead to the page behind it.
        disabled={disabled && !loading}
        aria-disabled={loading || undefined}
        aria-busy={loading || undefined}
        onClick={loading ? event => event.preventDefault() : onClick}
        {...props}
      >
        {loading ? <><span className="invisible inline-flex items-center gap-1.5">{children}</span><Busy className="absolute" /></> : children}
      </Comp>
    );
  }
);
Button.displayName = 'Button';
