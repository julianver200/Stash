import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import { cn } from '@/lib/utils'

// DESIGN.md components.button: 32px, 600 13px, radius 8, 1px control-border; press scales to .97 (not under reduced motion).
// Sizes: sm (28) for toolbars, list tools and rows; default (32) for the app header, view heads and overlay footers;
// lg (36) only on the lock and first-run cards. Variants: outline is DESIGN's secondary, secondary is DESIGN's tonal.
// Focus uses the global 2px --color-focus outline (app.css), so no ring utilities here.
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border text-control leading-none font-semibold whitespace-nowrap transition-[color,background-color,border-color,scale] duration-120 ease-(--ease) active:scale-[.97] motion-reduce:active:scale-100 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'border-primary bg-primary text-primary-foreground hover:bg-(--color-primary-hover)',
        secondary:
          'border-(--color-accent) bg-secondary text-secondary-foreground hover:bg-(--color-accent) hover:text-(--color-on-accent)',
        outline: 'border-input bg-background text-foreground hover:bg-accent',
        ghost: 'border-transparent bg-transparent hover:bg-accent',
        quiet:
          'border-transparent bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
        destructive:
          'border-destructive bg-background text-destructive hover:bg-destructive hover:text-primary-foreground',
        link: 'border-transparent text-foreground underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-8 px-3.5',
        sm: 'h-7 px-2.5',
        lg: 'h-9 px-4',
        icon: 'size-8',
        'icon-sm': 'size-7',
        'icon-xs': "size-6 [&_svg:not([class*='size-'])]:size-3.5",
      },
    },
    defaultVariants: { variant: 'outline', size: 'default' },
  },
)

function Button({
  className,
  variant = 'outline',
  size = 'default',
  asChild = false,
  type,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button'
  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      type={asChild ? type : (type ?? 'button')}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
