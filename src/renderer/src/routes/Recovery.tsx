// "Forgot password? Use your recovery code" (PRD AC-21, P2-10; copy deck "Recovery entry").
import { useEffect, useState, type FormEvent } from 'react'
import { LockShell } from '../components/LockShell'
import { CodeSteps, confirmError } from '../components/CodeSteps'
import { Button } from '../components/ui/button'
import { TextField } from '@/components/TextField'
import { Figure } from '../components/Figure'
import { announce, api } from '../lib/api'
import { useAppStore } from '../stores/useAppStore'
import { STILL_WORKING } from '../lib/useSubmit'

export function Recovery({ onBack }: { onBack: () => void }) {
  const refresh = useAppStore((s) => s.refresh)
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [codeErr, setCodeErr] = useState<string | null>(null)
  const [pwErr, setPwErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [wait, setWait] = useState(0)
  const [pending, setPending] = useState<{ groups: string[]; confirm: [number, number] } | null>(
    null,
  )

  useEffect(() => {
    if (wait <= 0) return
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000)
    return () => window.clearTimeout(t)
  }, [wait])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (wait > 0) return
    setCodeErr(null)
    setPwErr(null)
    if (pw !== pw2) return setPwErr("Those passwords don't match.")
    setBusy(true)
    const r = await api.vaultUnlockRecovery({ code, newPassword: pw })
    setBusy(false)
    if (r.ok) {
      setCode('')
      setPw('')
      setPw2('')
      setPending(r.data)
      return
    }
    if (r.code === 'RECOVERY_TYPO') setCodeErr('That code has a typo.')
    else if (r.code === 'WRONG_RECOVERY_CODE')
      setCodeErr("That recovery code didn't unlock this vault.")
    else if (r.code === 'BACKOFF') setWait(r.detail?.['seconds'] ?? 1)
    else if (r.code === 'BUSY') announce(STILL_WORKING)
    else setCodeErr("That isn't available right now.")
  }

  return (
    <LockShell
      sideTitle="Vault recovery"
      sideCopy={
        pending
          ? 'Save your new recovery code to finish restoring access.'
          : 'Use your 14-group offline code to set a new master password.'
      }
      wide={Boolean(pending)}
      busy={busy}
      busyLabel="Checking the recovery code"
    >
      {pending ? (
        <CodeSteps
          groups={pending.groups}
          confirm={pending.confirm}
          title="Save your new recovery code"
          level={1}
          note="Your old recovery code no longer works."
          onCancel={() => {
            void api.vaultCancelPending({})
            setPending(null)
          }}
          onConfirm={async (g) => {
            const r = await api.vaultConfirmRecovery({ groups: g })
            if (!r.ok) return confirmError(r.code)
            announce('Vault recovered. Your old recovery code no longer works.')
            await refresh()
            return null
          }}
        />
      ) : (
        <form className="lockform" onSubmit={(e) => void submit(e)}>
          <div>
            <h1>Use your recovery code</h1>
            <p className="locklead">
              Enter your recovery code. You'll set a new password and get a new recovery code.
            </p>
          </div>
          <TextField
            label="Recovery code"
            className="mono"
            value={code}
            autoFocus
            error={codeErr}
            {...(wait > 0 ? { 'aria-describedby': 'recovery-backoff' } : {})}
            onChange={(e) => setCode(e.target.value)}
          />
          {wait > 0 && (
            <p className="errt" id="recovery-backoff">
              Too many attempts. Try again in <Figure value={wait} tone="danger" /> s.
            </p>
          )}
          <div className="row two">
            <TextField
              label="New password"
              type="password"
              revealable
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            <TextField
              label="Confirm new password"
              type="password"
              revealable
              value={pw2}
              error={pwErr}
              onChange={(e) => setPw2(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            variant="default"
            size="lg"
            className="w-full lock-submit"
            disabled={busy || wait > 0 || !code || !pw || !pw2}
          >
            Continue
          </Button>
          <div className="lock-foot">
            <button type="button" className="link" onClick={onBack}>
              Back to password
            </button>
          </div>
        </form>
      )}
    </LockShell>
  )
}
