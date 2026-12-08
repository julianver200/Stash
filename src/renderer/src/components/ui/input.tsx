import * as React from 'react'
import { cn } from '@/lib/utils'

// DESIGN.md components.input: 36px, radius 6, 1px control-border, 14px ink on surface.
// Focus: accent border plus the 2px focus ring offset by the surface; errors use aria-invalid.
function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
        'focus:border-(--color-accent) focus:shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-focus)] focus:outline-none focus-visible:outline-none',
        'aria-invalid:border-destructive',
        className,
      )}
      {...props}
    />
  )
}

export { Input }
