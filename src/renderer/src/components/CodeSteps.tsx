// The recovery-code steps shared by first run, recovery, and "New recovery code" (DESIGN.md
// first-run recovery-code and confirm): show the 14 groups once, then re-type two of them.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Printer } from 'lucide-react'
import { Button } from './ui/button'
import { TextField } from './TextField'
import { StateIcon } from './StateIcon'
import { fdate } from '../lib/format'

/** Group numbers as the code list shows them: 01 to 14. */
const pad = (n: number) => String(n).padStart(2, '0')

export const RECOVERY_COPY =
  "This is your recovery code. It's the only way back in if you forget your password. Print it or write it down, and keep it somewhere safe and offline."
export const RECOVERY_WARNING =
  'Anyone with this code can open your vault. If you lose both your password and this code, your vault cannot be opened. Nobody can recover it.'

export type CodeStep = 'show' | 'confirm'

interface Props {
  groups: string[]
  confirm: [number, number]
  title: string
  note?: string
  /** Resolves to an error message, or null when the code was committed. */
  onConfirm: (
    g: [{ index: number; value: string }, { index: number; value: string }],
  ) => Promise<string | null>
  onCancel: () => void
  /** The cancel button's name ("Cancel" by default; first run says "Start over"). */
  cancelLabel?: string
  /** 1 on a lock card, where the step title is the page heading and takes focus on each step. */
  level?: 1 | 2
  onStepChange?: (step: CodeStep) => void
}

export function CodeSteps({
  groups,
  confirm,
  title,
  note,
  onConfirm,
  onCancel,
  cancelLabel = 'Cancel',
  level = 2,
  onStepChange,
}: Props) {
  const [step, setStepState] = useState<CodeStep>('show')
  const [g1, setG1] = useState('')
  const [g2, setG2] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const valid = (v: string) => /^[0-9A-TV-Z]{4}$/i.test(v.trim())

  useEffect(() => {
    if (level === 1) heading.current?.focus()
  }, [step, level])

  function setStep(s: CodeStep) {
    setStepState(s)
    onStepChange?.(s)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const r = await onConfirm([
        { index: confirm[0], value: g1.trim() },
        { index: confirm[1], value: g2.trim() },
      ])
      if (r) setErr(r)
    } finally {
      setBusy(false)
    }
  }

  const H = level === 1 ? 'h1' : 'h2'
  const head = (text: string) => (
    <H
      ref={heading}
      tabIndex={level === 1 ? -1 : undefined}
      className={level === 1 ? undefined : 'ctitle'}
    >
      {text}
    </H>
  )
  const cancel = (
    <Button variant="ghost" size="lg" className="code-cancel" onClick={onCancel}>
      {cancelLabel}
    </Button>
  )
  const unsaved = <p className="meta">Nothing is saved until you confirm the code.</p>

  if (step === 'show') {
    return (
      <div className="cardform">
        {head(title)}
        <p>{RECOVERY_COPY}</p>
        {note ? <p className="meta">{note}</p> : null}
        <ol className="rcode mono" aria-label="Recovery code">
          {groups.map((g, i) => (
            <li key={i}>
              <span className="rn">{pad(i + 1)}</span>
              {g}
            </li>
          ))}
        </ol>
        <div className="notice">
          <StateIcon tone="warn" />
          <span>{RECOVERY_WARNING}</span>
        </div>
        <div className="code-actions">
          <Button
            variant="default"
            size="lg"
            className="code-primary"
            onClick={() => setStep('confirm')}
          >
            I saved it
          </Button>
          <Button variant="outline" size="lg" className="code-sec" onClick={() => window.print()}>
            <Printer aria-hidden="true" />
            Print
          </Button>
          {cancel}
        </div>
        {unsaved}
        {createPortal(<PrintSheet groups={groups} />, document.body)}
      </div>
    )
  }
  return (
    <form className="cardform" onSubmit={(e) => void submit(e)}>
      {head('Confirm your recovery code')}
      <p>
        Type the 4 characters you saved as groups {pad(confirm[0])} and {pad(confirm[1])}.
      </p>
      <div className="row two">
        <TextField
          label={`Group ${pad(confirm[0])}`}
          placeholder="4 characters"
          autoCapitalize="characters"
          spellCheck={false}
          className="mono"
          maxLength={4}
          value={g1}
          autoFocus
          onChange={(e) => setG1(e.target.value)}
        />
        <TextField
          label={`Group ${pad(confirm[1])}`}
          placeholder="4 characters"
          autoCapitalize="characters"
          spellCheck={false}
          className="mono"
          maxLength={4}
          value={g2}
          error={err}
          onChange={(e) => setG2(e.target.value)}
        />
      </div>
      <Button
        type="submit"
        variant="default"
        size="lg"
        className="w-full"
        disabled={busy || !valid(g1) || !valid(g2)}
      >
        Continue
      </Button>
      <div className="code-links">
        <Button variant="ghost" className="code-back" onClick={() => setStep('show')}>
          Show the code again
        </Button>
        {cancel}
      </div>
      {unsaved}
    </form>
  )
}

/** Printed alone (print media); Stash writes no file itself. Portalled to the body so a dialog's
 *  transform cannot become its containing block. */
function PrintSheet({ groups }: { groups: string[] }) {
  return (
    <div className="printsheet" aria-hidden="true">
      <h1>Stash recovery code</h1>
      <p>{fdate(new Date().toISOString())}</p>
      <ol className="mono">
        {groups.map((g, i) => (
          <li key={i}>
            {pad(i + 1)} {g}
          </li>
        ))}
      </ol>
      <p>{RECOVERY_WARNING}</p>
    </div>
  )
}

export const confirmError = (code: string): string =>
  code === 'CONFIRM_MISMATCH'
    ? "Those groups don't match. Check the code you saved."
    : code === 'INVALID_INPUT'
      ? 'This code expired. Start over to get a new one.'
      : "Couldn't save. Your last change wasn't stored."
