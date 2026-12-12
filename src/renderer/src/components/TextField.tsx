// A labelled text field with the DESIGN.md error pattern (aria-invalid + described error), built on shadcn Input.
import { useId, useState, type InputHTMLAttributes, type Ref } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string
  error?: string | null
  hideLabel?: boolean
  /** Renders a right-aligned visibility toggle when `type="password"`. */
  revealable?: boolean
  ref?: Ref<HTMLInputElement>
}

export function TextField({
  label,
  error,
  hideLabel,
  revealable,
  type,
  className,
  id,
  ...props
}: TextFieldProps) {
  const auto = useId()
  const inputId = id ?? auto
  const errId = `${inputId}-err`
  const [shown, setShown] = useState(false)
  const canToggle = Boolean(revealable && type === 'password')
  const resolvedType = canToggle ? (shown ? 'text' : 'password') : type

  const input = (
    <Input
      id={inputId}
      type={resolvedType}
      className={cn(canToggle && 'pr-10', className)}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errId : undefined}
      autoComplete="off"
      spellCheck={false}
      {...props}
    />
  )

  return (
    <div className="fieldset">
      <label htmlFor={inputId} className={hideLabel ? 'sr' : 'flabel'}>
        {label}
      </label>
      {canToggle ? (
        <div className="pwfield">
          {input}
          <button
            type="button"
            className="pw-eye"
            aria-label={shown ? 'Hide password' : 'Show password'}
            aria-pressed={shown}
            onClick={() => setShown((v) => !v)}
          >
            {shown ? (
              <EyeOff className="size-4" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <Eye className="size-4" strokeWidth={1.75} aria-hidden="true" />
            )}
          </button>
        </div>
      ) : (
        input
      )}
      {error ? (
        <span className="errt" id={errId}>
          {error}
        </span>
      ) : null}
    </div>
  )
}
