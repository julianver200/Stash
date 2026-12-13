// Settings → Security (DESIGN.md security-dialogs; PRD AC-20, AC-24, AC-41 to AC-43).
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Archive } from 'lucide-react'
import { announce, api } from '../lib/api'
import { useVaultStore } from '../stores/useVaultStore'
import { fdate, plural } from '../lib/format'
import { CodeSteps, confirmError } from './CodeSteps'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { TextField } from './TextField'
import { SettingGroup, SettingRow } from './SettingRow'
import { EmptyState } from './EmptyState'
import { Figure } from './Figure'
import { StateIcon } from './StateIcon'
import { Progress } from './ui/progress'
import { FormError } from './FormError'
import { errorCopy, showErrors, useSubmit } from '../lib/useSubmit'
import { returnFocus } from '../lib/focus'

type Kind = 'password' | 'code' | 'backups' | 'export' | 'import' | null

/**
 * The one structure every security dialog shares: header (title and visible description), then the
 * body and its footer. A form body uses `className="contents"`, so its fields and footer take the
 * dialog's own 16px gap rather than stacking a second one.
 */
function Shell({
  open,
  onClose,
  title,
  description,
  busy = false,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  description: ReactNode
  /** While true, Esc, outside-click, and the close button do nothing (AC-14). */
  busy?: boolean
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent size="wide">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  )
}

/** Settings' Security and Data groups, which own their dialogs; Settings slots its own rows and groups in. */
export function SecuritySection({
  lead,
  appearance,
  system,
}: {
  lead: ReactNode
  appearance: ReactNode
  system: ReactNode
}) {
  const [open, setOpen] = useState<Kind>(null)
  const close = () => setOpen(null)
  return (
    <>
      <SettingGroup
        id="ssec"
        title="Security"
        description="Locking, your master password, and your recovery code."
      >
        {lead}
        <SettingRow
          label="Master password"
          description="Your recovery code keeps working after a change."
        >
          <Button onClick={() => setOpen('password')}>Change password</Button>
        </SettingRow>
        <SettingRow
          label="Recovery code"
          description="Your current code stops working once you confirm a new one."
        >
          <Button onClick={() => setOpen('code')}>New recovery code</Button>
        </SettingRow>
      </SettingGroup>
      {appearance}
      {system}
      <SettingGroup
        id="sdata"
        title="Data"
        description="Backups, and moving your vault in and out of Stash."
      >
        <SettingRow
          label="Backups"
          description={
            <>
              Stash keeps the <Figure value={7} /> most recent verified backups on this device.
            </>
          }
        >
          <Button onClick={() => setOpen('backups')}>View backups</Button>
        </SettingRow>
        <SettingRow
          label="Export"
          description="A separate encrypted file that opens only with the password you choose."
        >
          <Button onClick={() => setOpen('export')}>Export vault</Button>
        </SettingRow>
        <SettingRow
          label="Import"
          description="Adds entries beside yours. Nothing is merged or overwritten."
        >
          <Button onClick={() => setOpen('import')}>Import vault</Button>
        </SettingRow>
      </SettingGroup>
      {open === 'password' ? <ChangePassword onClose={close} /> : null}
      {open === 'code' ? <NewCode onClose={close} /> : null}
      {open === 'backups' ? <Backups onClose={close} /> : null}
      {open === 'export' ? <Export onClose={close} /> : null}
      {open === 'import' ? <Import onClose={close} /> : null}
    </>
  )
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [err, setErr] = useState<{ cur?: string; again?: string }>({})
  const [busy, setBusy] = useState(false)
  // Its own busy flag, not useSubmit's run: the KDF can outlast run's 20 s slow-call timeout.
  const { error, setError } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    if (next !== again)
      return showErrors(form.current, () => setErr({ again: "Those passwords don't match." }))
    setErr({})
    setBusy(true)
    const r = await api.vaultChangePassword({ current: cur, next })
    setBusy(false)
    if (!r.ok)
      return showErrors(form.current, () =>
        r.code === 'WRONG_PASSWORD'
          ? setErr({ cur: "That isn't your current password." })
          : setError(
              errorCopy(r.code, { INVALID_INPUT: "Couldn't change it. Nothing was changed." }),
            ),
      )
    announce('Password changed. Your recovery code still works.')
    onClose()
  }
  return (
    <Shell
      open
      onClose={onClose}
      busy={busy}
      title="Change master password"
      description="Your recovery code keeps working after a change."
    >
      <form ref={form} className="contents" onSubmit={(e) => void submit(e)}>
        <TextField
          label="Current password"
          type="password"
          value={cur}
          autoFocus
          error={err.cur}
          onChange={(e) => setCur(e.target.value)}
        />
        <TextField
          label="New password"
          type="password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <TextField
          label="Confirm new password"
          type="password"
          value={again}
          error={err.again}
          onChange={(e) => setAgain(e.target.value)}
        />
        <FormError message={error} />
        {busy ? <Progress label="Changing password" /> : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="default" disabled={busy || !cur || !next || !again}>
            {busy ? 'Changing password…' : 'Change password'}
          </Button>
        </DialogFooter>
      </form>
    </Shell>
  )
}

function NewCode({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [pending, setPending] = useState<{ groups: string[]; confirm: [number, number] } | null>(
    null,
  )
  const { busy, error, run, fail } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    setErr(null)
    const r = await run(() => api.vaultRegenerateRecovery({ password: pw }))
    if (!r) return
    if (!r.ok) {
      // A wrong password is the field's fault; anything else is the form's. Render it, then focus it.
      return showErrors(form.current, () => {
        setPw('')
        if (r.code === 'WRONG_PASSWORD') setErr("That isn't your current password.")
        else fail(r)
      })
    }
    setPw('')
    setPending(r.data)
  }
  const cancel = () => {
    if (pending) void api.vaultCancelPending({})
    onClose()
  }
  return (
    <Shell
      open
      onClose={cancel}
      busy={busy}
      title="New recovery code"
      description="Your current recovery code stops working once you confirm a new one."
    >
      {pending ? (
        <CodeSteps
          groups={pending.groups}
          confirm={pending.confirm}
          title="Save your new recovery code"
          onCancel={cancel}
          onConfirm={async (g) => {
            const r = await api.vaultConfirmRecovery({ groups: g })
            if (!r.ok) return confirmError(r.code)
            announce('New recovery code saved. The old one no longer works.')
            onClose()
            return null
          }}
        />
      ) : (
        <form ref={form} className="contents" onSubmit={(e) => void submit(e)}>
          <TextField
            label="Master password"
            type="password"
            value={pw}
            autoFocus
            error={err}
            onChange={(e) => setPw(e.target.value)}
          />
          <FormError message={error} />
          <DialogFooter>
            <Button variant="ghost" onClick={cancel} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="default" disabled={busy || !pw}>
              {busy ? 'Checking…' : 'Continue'}
            </Button>
          </DialogFooter>
        </form>
      )}
    </Shell>
  )
}

type Backup = { index: number; createdAt: string; verified: boolean; preUpgrade?: boolean }

function Backups({ onClose }: { onClose: () => void }) {
  // null while loading; 'error' when the list call fails (never shown as "no backups").
  const [list, setList] = useState<Backup[] | null | 'error'>(null)
  const [ask, setAsk] = useState<Backup | null>(null)
  const [askOpen, setAskOpen] = useState(false)
  // No trigger owns the alert (each row's Restore opens it), so it returns focus to that button.
  const askFrom = useRef<HTMLElement | null>(null)
  const { busy, error, run, fail } = useSubmit()
  const restoreFailed = useRef(false)
  async function restore() {
    restoreFailed.current = false
    if (!ask) return
    // A slow restore releases the alert (it can be closed) and still finishes; only a skipped
    // second click returns undefined.
    const r = await run(() =>
      api.backupRestore(ask.preUpgrade ? { preUpgrade: true } : { index: ask.index }),
    )
    if (!r) return
    setAskOpen(false)
    // Success locks Stash, which closes this dialog; a failure is said in the Backups dialog.
    if (!r.ok) {
      restoreFailed.current = true
      fail(r, { NOT_FOUND: 'That backup no longer exists. Choose another one.' })
    }
  }
  const fetchList = () => {
    setList(null)
    void api.backupList({}).then((r) => setList(r.ok ? r.data.backups : 'error'))
  }
  useEffect(fetchList, [])
  let body: ReactNode
  if (list === null) {
    body = (
      <div className="grid gap-2">
        <Progress label="Loading backups" />
        <p className="text-meta text-muted-foreground">Loading backups…</p>
      </div>
    )
  } else if (list === 'error') {
    body = (
      <div className="flex items-center gap-3">
        <p className="flex min-w-0 items-center gap-2 text-meta text-destructive">
          <StateIcon tone="danger" />
          Couldn't load the backups.
        </p>
        <Button size="sm" variant="outline" onClick={fetchList}>
          Try again
        </Button>
      </div>
    )
  } else if (list.length === 0) {
    body = (
      <EmptyState
        icon={Archive}
        title="No backups yet"
        description="Stash makes the first one the next time you unlock."
      />
    )
  } else {
    body = (
      <ul className="blist" aria-label="Backups">
        {list.map((b) => (
          <li key={b.preUpgrade ? 'pre-upgrade' : b.index}>
            <span className="mono">{fdate(b.createdAt)}</span>
            <span className="flex flex-wrap items-center gap-2">
              {b.verified ? (
                <span className="flex items-center gap-1.5 text-meta text-(color:--color-success)">
                  <StateIcon tone="ok" />
                  Verified
                </span>
              ) : (
                <span className="flex items-center gap-1.5 text-meta text-(color:--color-warning)">
                  <StateIcon tone="warn" />
                  Not verified
                </span>
              )}
              {b.preUpgrade ? <Badge variant="outline">Before upgrade</Badge> : null}
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={(e) => {
                askFrom.current = e.currentTarget
                setAsk(b)
                setAskOpen(true)
              }}
            >
              Restore
            </Button>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <Shell
      open
      onClose={onClose}
      busy={busy}
      title="Backups"
      description={
        <>
          Stash keeps the <Figure value={7} /> most recent verified backups: one each day you
          unlock, and one after each password or recovery-code change.
        </>
      }
    >
      {body}
      <FormError message={error} />
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Close
        </Button>
      </DialogFooter>
      {/* Decision 4: Restore confirms in its own alert; `ask` outlives `askOpen` so the date holds while closing. */}
      <AlertDialog open={askOpen} onOpenChange={(o) => !busy && setAskOpen(o)}>
        <AlertDialogContent
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            // After a failure, focus goes to the error so it is read; else back to the row's Restore.
            const errEl = document.querySelector<HTMLElement>('[data-form-error]')
            if (restoreFailed.current && errEl) errEl.focus()
            else returnFocus(askFrom.current)
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle tone="warn">
              {ask?.preUpgrade
                ? `Restore the before-upgrade backup from ${fdate(ask.createdAt)}?`
                : `Restore the backup from ${ask ? fdate(ask.createdAt) : ''}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              Stash keeps a copy of your current vault, then locks. Unlock with your current master
              password.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus disabled={busy}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={busy}
              onClick={(e) => {
                // Stay open while it runs; restore() closes the alert once it has answered.
                e.preventDefault()
                void restore()
              }}
            >
              {busy ? 'Restoring…' : 'Restore and lock'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Shell>
  )
}

function Export({ onClose }: { onClose: () => void }) {
  const [pw, setPw] = useState('')
  const [again, setAgain] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Its own busy flag: the save dialog waits on the user, which must not trip run's timeout.
  const { error, setError } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError(null)
    if (pw !== again) return showErrors(form.current, () => setErr("Those passwords don't match."))
    setErr(null)
    setBusy(true)
    const r = await api.vaultExport({ exportPassword: pw })
    setBusy(false)
    if (r.ok) {
      announce('Vault exported.')
      return onClose()
    }
    if (r.code === 'CANCELLED') return // Cancelling the save dialog closes nothing and says nothing.
    showErrors(form.current, () => setError("Couldn't write the export. Nothing was saved."))
  }
  return (
    <Shell
      open
      onClose={onClose}
      busy={busy}
      title="Export vault"
      description="The export is a separate encrypted file that opens only with the password you choose here. It holds no recovery code."
    >
      <form ref={form} className="contents" onSubmit={(e) => void submit(e)}>
        <TextField
          label="Export password"
          type="password"
          value={pw}
          autoFocus
          onChange={(e) => setPw(e.target.value)}
        />
        <TextField
          label="Confirm export password"
          type="password"
          value={again}
          error={err}
          onChange={(e) => setAgain(e.target.value)}
        />
        <FormError message={error} />
        {busy ? <Progress label="Exporting" /> : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="default" disabled={busy || !pw || !again}>
            {busy ? 'Exporting…' : 'Export'}
          </Button>
        </DialogFooter>
      </form>
    </Shell>
  )
}

function Import({ onClose }: { onClose: () => void }) {
  const [importId, setImportId] = useState<string | null>(null)
  const [pw, setPw] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { error, setError } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  async function choose() {
    setErr(null)
    const r = await api.vaultImport({})
    if (r.ok) return setImportId(r.data.importId)
    if (r.code === 'CANCELLED') return
    setErr(
      r.code === 'FILE_TOO_LARGE'
        ? "That's too large to import."
        : r.code === 'NOT_A_VAULT'
          ? "This isn't a Stash export."
          : r.code === 'NEWER_VERSION'
            ? 'This export was made by a newer version of Stash.'
            : 'This export file is damaged.',
    )
  }
  async function unlock(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setErr(null)
    setError(null)
    setBusy(true)
    const r = await api.vaultImportUnlock({ importId: importId!, password: pw })
    setBusy(false)
    if (!r.ok) {
      // The password's own faults stay on its field; any other failure is the form's (#7).
      return showErrors(form.current, () =>
        r.code === 'WRONG_PASSWORD'
          ? setErr("That password didn't open this export.")
          : r.code === 'BACKOFF'
            ? setErr(`Too many attempts. Try again in ${r.detail?.['seconds'] ?? 1} s.`)
            : setError("Couldn't import it. Nothing was changed."),
      )
    }
    setPw('')
    const { imported, damaged, renamed } = r.data
    void useVaultStore.getState().load()
    setResult(
      `Imported ${plural(imported, 'entry', 'entries')}${renamed ? `, ${renamed} renamed` : ''}${damaged ? `, ${damaged} damaged and skipped` : ''}.`,
    )
    announce('Import finished.')
  }
  return (
    <Shell
      open
      onClose={onClose}
      busy={busy}
      title="Import a Stash export"
      description={
        'Imported entries are added beside yours. Nothing is merged or overwritten; a project whose name is taken gets "(imported)".'
      }
    >
      {result ? (
        <>
          <p role="status">{result}</p>
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </>
      ) : importId ? (
        <form ref={form} className="contents" onSubmit={(e) => void unlock(e)}>
          <TextField
            label="Export password"
            type="password"
            value={pw}
            autoFocus
            error={err}
            onChange={(e) => setPw(e.target.value)}
          />
          <FormError message={error} />
          {busy ? <Progress label="Importing" /> : null}
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" variant="default" disabled={busy || !pw}>
              {busy ? 'Importing…' : 'Import'}
            </Button>
          </DialogFooter>
        </form>
      ) : (
        <>
          {err ? <p className="errt">{err}</p> : null}
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="default" onClick={() => void choose()}>
              Choose a file
            </Button>
          </DialogFooter>
        </>
      )}
    </Shell>
  )
}
