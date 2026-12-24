import * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';

const TooltipProvider = TooltipPrimitive.Provider;

// for controls that show only a sign. the text is also their accessible name.
function Tooltip({ label, keys, side = 'bottom', children }: { label: string; keys?: string; side?: 'top' | 'right' | 'bottom' | 'left'; children: React.ReactElement }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={4} collisionPadding={4} aria-hidden="true"
          className="z-50 flex gap-2 rounded border border-edge bg-raised px-2 py-1 text-xs text-ink">
          {label}{keys && <span className="font-mono text-ink-3">{keys}</span>}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

export { Tooltip, TooltipProvider };
