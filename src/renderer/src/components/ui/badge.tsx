import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import { cn } from '@/lib/utils'

// DESIGN.md tags. env-*: the environment as an 18px label-face caps tag; only prod (red) and staging
// (amber) carry colour, dev and custom names are a neutral outline. kind: the detail head's kind tag.
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center gap-1 overflow-hidden rounded-sm border whitespace-nowrap [&>svg]:pointer-events-none [&>svg]:size-3.5',
  {
    variants: {
      variant: {
        env: 'h-[18px] max-w-[200px] border-input px-1.5 font-label text-section leading-4 font-semibold tracking-[.06em] text-foreground uppercase',
        'env-staging':
          'h-[18px] max-w-[200px] border-(--color-env-staging) bg-(--color-env-staging) px-1.5 font-label text-section leading-4 font-semibold tracking-[.06em] text-foreground uppercase dark:text-primary-foreground',
        'env-prod':
          'h-[18px] max-w-[200px] border-(--color-env-prod) bg-(--color-env-prod) px-1.5 font-label text-section leading-4 font-semibold tracking-[.06em] text-primary-foreground uppercase',
        outline: 'border-input px-2 py-0.5 text-meta font-medium text-foreground',
      },
    },
    defaultVariants: { variant: 'outline' },
  },
)

function Badge({
  className,
  variant = 'outline',
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span'
  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
