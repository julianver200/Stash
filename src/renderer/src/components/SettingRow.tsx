// A settings row (owner, 2026-12-01): the label and one line on what it does on the left, the control on the
// right. Notices and errors for the row sit under its description, so the control column stays aligned.
import type { ReactNode } from 'react'

export function SettingRow({
  label,
  htmlFor,
  labelId,
  description,
  notes,
  children,
}: {
  label: string
  htmlFor?: string
  labelId?: string
  description?: ReactNode
  notes?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="setrow">
      <div className="setrow-text">
        {htmlFor ? (
          <label htmlFor={htmlFor} id={labelId} className="setrow-label">
            {label}
          </label>
        ) : (
          <span id={labelId} className="setrow-label">
            {label}
          </span>
        )}
        {description ? <p className="setrow-desc">{description}</p> : null}
        {notes}
      </div>
      <div className="setrow-ctl">{children}</div>
    </div>
  )
}

export function SettingGroup({
  id,
  title,
  description,
  children,
}: {
  id: string
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <section className="setgroup" aria-labelledby={id}>
      <header className="setgroup-head">
        <h2 id={id}>{title}</h2>
        <p>{description}</p>
      </header>
      <div className="setgroup-rows">{children}</div>
    </section>
  )
}
