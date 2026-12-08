import * as React from 'react'
import { cn } from '@/lib/utils'

// DESIGN.md keycap: mono 500 12px/18px, min-width 20, padding 0 5px, 1px control-border, radius 4.
function Kbd({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        'pointer-events-none inline-flex h-5 min-w-5 flex-none items-center justify-center gap-1 rounded-sm border border-input bg-background px-[5px] font-mono text-xs leading-[18px] font-medium text-foreground tabular-nums select-none',
        "[&_svg:not([class*='size-'])]:size-3",
        className,
      )}
      {...props}
    />
  )
}

function KbdGroup({ className, ...props }: React.ComponentProps<'kbd'>) {
  return (
    <kbd
      data-slot="kbd-group"
      className={cn('inline-flex items-center gap-1', className)}
      {...props}
    />
  )
}

export { Kbd, KbdGroup }
