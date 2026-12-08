// A labelled text field with the DESIGN.md error pattern (aria-invalid + described error), built on shadcn Input.
import { useId, type InputHTMLAttributes, type Ref } from 'react'
import { Input } from '@/components/ui/input'

export type TextFieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string
  error?: string | null
  hideLabel?: boolean
  ref?: Ref<HTMLInputElement>
}

export function TextField({ label, error, hideLabel, id, ...props }: TextFieldProps) {
  const auto = useId()
  const inputId = id ?? auto
  const errId = `${inputId}-err`
  return (
    <div className="fieldset">
      <label htmlFor={inputId} className={hideLabel ? 'sr' : 'flabel'}>
        {label}
      </label>
      <Input
        id={inputId}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errId : undefined}
        autoComplete="off"
        spellCheck={false}
        {...props}
      />
      {error ? (
        <span className="errt" id={errId}>
          {error}
        </span>
      ) : null}
    </div>
  )
}
