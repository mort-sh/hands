import { forwardRef, type ComponentProps, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Keys } from './Keys';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface IconButtonProps extends Omit<ComponentProps<typeof Button>, 'children'> {
  label: string;
  keys?: string[];
  icon: ReactNode;
  side?: 'top' | 'bottom' | 'left' | 'right';
  active?: boolean;
}

/** Icon-only button with a dwell tooltip naming the action and its hotkey. */
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, keys, icon, side = 'top', active, className, ...props },
  ref,
) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={ref}
          variant="ghost"
          size="icon"
          aria-label={label}
          className={cn(
            'size-9 rounded-md text-foreground/85 hover:text-foreground',
            active && 'bg-primary/15 text-primary hover:bg-primary/20 hover:text-primary',
            className,
          )}
          {...props}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={8}>
        <span>{label}</span>
        {keys?.length ? <Keys keys={keys} /> : null}
      </TooltipContent>
    </Tooltip>
  );
});
