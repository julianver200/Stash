// Lock screen (DESIGN.md components.lock-screen; PRD AC-3, AC-13, AC-14 notice).
import { lazy, Suspense, useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, CornerDownLeft } from 'lucide-react'
import { LockShell } from '../components/LockShell'
import { Button } from '../components/ui/button'
import { TextField } from '@/components/TextField'
import { Figure } from '../components/Figure'
import { announce, api, has } from '../lib/api'
import { useAppStore } from '../stores/useAppStore'
import { STILL_WORKING } from '../lib/useSubmit'

const Recovery = lazy(() => import('./Recovery').then((m) => ({ default: m.Recovery })))

const BACKOFF = 'Too many attempts.'
const WRONG = "That password didn't unlock this vault. Try again, or use your recovery code."

export function Unlock() {
  const status = useAppStore((s) => s.status)
  const refresh = useAppStore((s) => s.refresh)
  const show = useAppStore((s) => s.show)
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [wait, setWait] = useState(status?.backoffSeconds ?? 0)
  const [busy, setBusy] = useState(false)
  const [slow, setSlow] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const [recovering, setRecovering] = useState(false)
  const [migrationFailed, setMigrationFailed] = useState(false)

  useEffect(() => {
    if (wait <= 0) return
    const t = window.setTimeout(() => setWait((w) => w - 1), 1000)
    return () => window.clearTimeout(t)
  }, [wait])

  useEffect(() => {
    if (wait === 0 && err === BACKOFF) setErr(null)
  }, [wait, err])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!pw || busy || wait > 0) return
    setBusy(true)
    const slowTimer = window.setTimeout(() => setSlow(true), 1000)
    const r = await api.vaultUnlock({ password: pw })
    window.clearTimeout(slowTimer)
    setBusy(false)
    setSlow(false)
    if (r.ok) {
      setPw('')
      await refresh()
      return
    }
    switch (r.code) {
      case 'WRONG_PASSWORD': {
        setErr(WRONG)
        setPw('')
        field.current?.focus()
        // The next attempt is delayed (AC-3); keep Unlock disabled until it may run.
        const st = await api.vaultStatus({})
        if (st.ok) setWait(st.data.backoffSeconds)
        break
      }
      case 'BACKOFF': {
        const s = r.detail?.['seconds'] ?? 1
        setWait(s)
        setErr(BACKOFF)
        break
      }
      case 'CORRUPT_VAULT':
      case 'NOT_A_VAULT':
        show('damaged')
        break
      case 'NEWER_VERSION':
        show('newer')
        break
      case 'MIGRATION_FAILED':
        setMigrationFailed(true)
        break
      case 'BUSY':
        // Another vault call is still running; nothing failed, so say so without an error (#29).
        announce(STILL_WORKING)
        break
      default:
        setErr("That isn't available right now.")
    }
  }

  if (recovering)
    return (
      <Suspense fallback={null}>
        <Recovery onBack={() => setRecovering(false)} />
      </Suspense>
    )

  if (migrationFailed) {
    return (
      <LockShell
        sideTitle="Upgrade failed"
        sideCopy="Stash left your vault file untouched. Nothing was changed."
      >
        <div className="lockform">
          <h1>This vault couldn't be upgraded.</h1>
          <div className="notice" role="alert">
            <AlertTriangle className="i" aria-hidden="true" />
            <span>
              Stash couldn&apos;t upgrade this vault. Nothing was changed. Your previous version of
              Stash can still open it.
            </span>
          </div>
          <Button
            type="button"
            variant="default"
            size="lg"
            className="w-full lock-submit"
            onClick={() => void api.appQuit({})}
          >
            Quit
          </Button>
        </div>
      </LockShell>
    )
  }

  // Any running delay shows its countdown, whether it came from BACKOFF or after a wrong password.
  const backoff = wait > 0

  return (
    <LockShell
      sideTitle="Vault locked"
      sideCopy="Local encrypted storage. All entries stay on this machine with zero network access."
      busy={slow}
      busyLabel="Unlocking"
    >
      <form className="lockform" onSubmit={submit} aria-busy={busy}>
        <div>
          <h1>Unlock Stash</h1>
          <p className="locklead">Enter your master password to open your vault.</p>
        </div>
        {status?.lastLock?.discardedEdit && (
          <div className="notice">
            <AlertTriangle className="i" aria-hidden="true" />
            <span>Stash locked while you were editing. Unsaved changes were discarded.</span>
          </div>
        )}
        <TextField
          ref={field}
          label="Master password"
          placeholder="Master password"
          type="password"
          revealable
          autoFocus
          value={pw}
          error={err === BACKOFF ? null : err}
          {...(backoff ? { 'aria-describedby': 'unlock-backoff' } : {})}
          onChange={(e) => setPw(e.target.value)}
        />
        {backoff && (
          <p className="errt" id="unlock-backoff">
            Too many attempts. Try again in <Figure value={wait} tone="danger" /> s.
          </p>
        )}
        <Button
          type="submit"
          variant="default"
          size="lg"
          className="w-full lock-submit"
          disabled={!pw || busy || wait > 0}
        >
          <span>{slow ? 'Unlocking…' : 'Unlock'}</span>
          <span className="lock-enter" aria-hidden="true">
            <CornerDownLeft className="size-3.5" />
          </span>
        </Button>
        {slow ? (
          <p className="meta" role="status">
            Upgrading vault…
          </p>
        ) : null}
        <div className="lock-foot">
          {has('vaultUnlockRecovery') ? (
            <button type="button" className="link" onClick={() => setRecovering(true)}>
              Forgot password? Use your recovery code
            </button>
          ) : null}
          <span className="meta">Auto-locks when idle</span>
        </div>
      </form>
    </LockShell>
  )
}
