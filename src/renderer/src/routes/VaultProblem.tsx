// The damaged-vault and newer-version cards (copy deck). Neither renders a password field. A
// damaged vault offers its kept backups (AC-42), or, with none, "Set up a new vault", which moves
// the damaged file aside and never deletes it (PRD edge case, owner decision 2026-12-01).
import { AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { LockShell } from '../components/LockShell'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { api } from '../lib/api'
import { fdate } from '../lib/format'
import { useAppStore } from '../stores/useAppStore'

type BackupItem = {
  index: number
  createdAt: string
  verified: boolean
  preUpgrade?: boolean
}

export function Damaged() {
  const refresh = useAppStore((s) => s.refresh)
  const [backups, setBackups] = useState<BackupItem[] | null>(null)
  const [ask, setAsk] = useState<BackupItem | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    void api.backupList({}).then((r) => setBackups(r.ok ? r.data.backups : []))
  }, [])

  async function restore(b: BackupItem) {
    const r = await api.backupRestore(b.preUpgrade ? { preUpgrade: true } : { index: b.index })
    if (!r.ok) return setErr("That backup couldn't be restored. Try another.")
    await refresh()
  }

  return (
    <LockShell
      sideTitle="Vault file damaged"
      sideCopy="Restore a local backup to continue. Stash left the unreadable file untouched."
    >
      <div className="lockform">
        <h1>This vault file is damaged.</h1>
        {backups === null ? null : backups.length ? (
          <>
            <div className="notice">
              <AlertTriangle className="i" aria-hidden="true" />
              <span>Stash didn't try to unlock it. Restore a backup to keep going.</span>
            </div>
            <ul className="blist" aria-label="Backups">
              {backups.map((b) => {
                const selected = ask
                  ? Boolean(ask.preUpgrade) === Boolean(b.preUpgrade) && ask.index === b.index
                  : false
                return (
                  <li key={b.preUpgrade ? 'pre-upgrade' : b.index}>
                    <span className="mono">{fdate(b.createdAt)}</span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="meta">{new Date(b.createdAt).toLocaleTimeString()}</span>
                      {b.preUpgrade ? <Badge variant="outline">Before upgrade</Badge> : null}
                    </span>
                    {selected ? (
                      <span className="row">
                        <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
                          Cancel
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => void restore(b)}>
                          Restore
                        </Button>
                      </span>
                    ) : (
                      <Button size="sm" onClick={() => setAsk(b)}>
                        Restore a backup
                      </Button>
                    )}
                  </li>
                )
              })}
            </ul>
            {ask !== null ? (
              <p className="meta">
                Stash keeps a copy of the damaged file, then replaces it with this backup. Unlock
                with your current password.
              </p>
            ) : null}
            {err ? <p className="errt">{err}</p> : null}
          </>
        ) : (
          <>
            <p className="locklead">
              This vault file is damaged and no backup is available. If you exported this vault,
              import that export into a new vault.
            </p>
            <Button
              variant="default"
              size="lg"
              className="w-full lock-submit"
              onClick={() =>
                void api.vaultSetAsideDamaged({}).then(async (r) => {
                  if (r.ok) await refresh()
                })
              }
            >
              Set up a new vault
            </Button>
            <p className="meta">The damaged file is kept beside the new vault, never deleted.</p>
          </>
        )}
      </div>
    </LockShell>
  )
}

export function Newer() {
  return (
    <LockShell
      sideTitle="Update required"
      sideCopy="Open this vault with the matching or newer version of Stash."
    >
      <div className="lockform">
        <h1>This vault was made by a newer version of Stash.</h1>
        <p className="locklead">Update Stash to open it. Stash didn't change the file.</p>
      </div>
    </LockShell>
  )
}
