// "Forgot password? Use your recovery code" (PRD AC-21, P2-10; copy deck "Recovery entry").
import { useEffect, useState, type FormEvent } from 'react'
import { BrandMark } from '../components/BrandMark'
import { CodeSteps, confirmError } from '../components/CodeSteps'
import { Button } from '../components/ui/button'
import { TextField } from '@/components/TextField'
import { Figure } from '../components/Figure'
import { Progress } from '../components/ui/progress'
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
    <div className="lock">
      <div className={pending ? 'lockcard wide' : 'lockcard'}>
        {busy ? <Progress label="Checking the recovery code" /> : null}
        <BrandMark />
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
          <form className="cardform" onSubmit={(e) => void submit(e)}>
            <h1>Use your recovery code</h1>
            <p>Enter your recovery code. You'll set a new password and get a new recovery code.</p>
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
            <TextField
              label="New password"
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
            />
            <TextField
              label="Confirm new password"
              type="password"
              value={pw2}
              error={pwErr}
              onChange={(e) => setPw2(e.target.value)}
            />
            <Button
              type="submit"
              variant="default"
              size="lg"
              className="w-full"
              disabled={busy || wait > 0 || !code || !pw || !pw2}
            >
              Continue
            </Button>
            <button type="button" className="link" onClick={onBack}>
              Back to password
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
