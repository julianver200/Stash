import type { ReactNode } from 'react'

/** The full-pane editors' actions: Cancel and Save right under the last field, right-aligned to it (owner, 2026-12-01).
 *  `lead` is an optional hint set at the field's left edge on the same line, such as Paste .env's "Paste a .env file…". */
export function EditorFooter({ lead, children }: { lead?: ReactNode; children: ReactNode }) {
  return (
    <div className="efoot">
      {lead ? <div className="efoot-lead">{lead}</div> : null}
      {children}
    </div>
  )
}
