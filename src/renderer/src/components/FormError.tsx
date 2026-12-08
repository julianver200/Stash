// The one form-level error (AC-14): a failure that is not a field's fault is shown here, above the
// footer, as a danger-fill message with an icon and words; it is focusable so a failed submit can
// move focus to it (lib/useSubmit focusFirstInvalid).
import type { ReactNode } from 'react'
import { StateIcon } from './StateIcon'

export function FormError({
  message,
  id,
  action,
}: {
  message: string | null
  id?: string
  /** One recovery control after the message, such as a note editor's "Try again". */
  action?: ReactNode
}) {
  if (!message) return null
  return (
    <div className="formerr" role="alert" id={id} tabIndex={-1} data-form-error>
      <StateIcon tone="danger" />
      <span className="min-w-0 flex-1">{message}</span>
      {action}
    </div>
  )
}
