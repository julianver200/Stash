import * as React from 'react'
import { cn } from '@/lib/utils'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'

import { Button } from '@/components/ui/button'
import { StateIcon } from '@/components/StateIcon'

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        'fixed inset-0 z-50 bg-(--scrim) backdrop-blur-[var(--scrim-blur)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 duration-120 ease-(--ease) data-[state=closed]:duration-80',
        className,
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = false,
  size = 'default',
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
  /** DESIGN.md dialogs: 480 by default; wide (560) for the shortcuts list and the recovery-code steps. */
  size?: 'default' | 'wide'
}) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        data-size={size}
        className={cn(
          'fixed top-[50%] left-[50%] z-50 grid w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 rounded-lg border bg-background p-6 shadow-lg duration-200 ease-(--ease-emph) data-[state=closed]:duration-120 outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-96 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-96',
          size === 'wide' ? 'sm:max-w-[560px]' : 'sm:max-w-[480px]',
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-2 text-center sm:text-left', className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close asChild>
          <Button variant="outline">Close</Button>
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

/** The plain text of a title's children, for the truncation tooltip; undefined when it has elements. */
function textOf(node: React.ReactNode): string | undefined {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node) && node.every((c) => typeof c === 'string' || typeof c === 'number'))
    return node.join('')
  return undefined
}

type TitleSlotProps = {
  /** DESIGN.md state-icon dialogs: a danger or warning dialog puts its state icon before the title. */
  tone?: 'danger' | 'warn'
  /** The full title for the truncation tooltip, when the children are not plain text. */
  titleText?: string
  /** A question that must be read whole (a confirm): wrap and balance it instead of truncating a name. */
  wrap?: boolean
}

/** The title's inner slot, shared with AlertDialogTitle: the state icon, then the text, which
 *  truncates with a tooltip by default (a name), or wraps when `wrap` is set (a question). */
function TitleSlot({
  tone,
  titleText,
  wrap,
  children,
}: TitleSlotProps & { children?: React.ReactNode }) {
  return (
    <>
      {tone ? <StateIcon tone={tone} /> : null}
      {wrap ? (
        <span className="min-w-0 text-balance wrap-anywhere">{children}</span>
      ) : (
        <span className="min-w-0 truncate" title={titleText ?? textOf(children)}>
          {children}
        </span>
      )}
    </>
  )
}

function DialogTitle({
  className,
  tone,
  titleText,
  wrap,
  children,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title> & TitleSlotProps) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        'flex max-w-full min-w-0 items-center gap-2 text-pane leading-tight font-semibold',
        className,
      )}
      {...props}
    >
      <TitleSlot tone={tone} titleText={titleText} wrap={wrap}>
        {children}
      </TitleSlot>
    </DialogPrimitive.Title>
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-data text-pretty text-muted-foreground', className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  TitleSlot,
  type TitleSlotProps,
}
