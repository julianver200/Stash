// Environment detail extras: Diff (AC-12), Notes (AC-37), and Move a KEY (AC-40).
import { AlertTriangle, ArrowLeftRight, FileText, Plus } from 'lucide-react'
import { flushSync } from 'react-dom'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { Meta } from '../../../shared/ipc/meta'
import { announce, api } from '../lib/api'
import { rel } from '../lib/format'
import { EmptyState } from './EmptyState'
import { FormError } from './FormError'
import { focusFirstInvalid, useSubmit } from '../lib/useSubmit'
import { useVaultStore } from '../stores/useVaultStore'

const MARK: Record<string, [string, string]> = {
  added: ['+', 'diff-added'],
  removed: ['−', 'diff-removed'],
  changed: ['~', 'diff-changed'],
  same: ['=', 'ink-muted'],
}

export function DiffTab({ env }: { env: Meta }) {
  const items = useVaultStore((s) => s.items)
  const others = items.filter(
    (e) => e.kind === 'environment' && e.projectId === env.projectId && e.id !== env.id,
  )
  const [other, setOther] = useState(
    () => (others.find((e) => e.name === 'staging') ?? others[0])?.id ?? '',
  )
  const [rows, setRows] = useState<{ key: string; mark: string }[] | null>(null)
  const [failed, setFailed] = useState(false)
  const otherUpdated = others.find((e) => e.id === other)?.updatedAt
  useEffect(() => {
    if (!other) return
    let live = true
    void api.envDiff({ left: other, right: env.id }).then((r) => {
      if (!live) return
      setFailed(!r.ok)
      setRows(r.ok ? r.data.rows : null)
    })
    return () => {
      live = false
    }
  }, [other, env.id, env.updatedAt, otherUpdated])
  if (!others.length)
    return (
      <EmptyState
        icon={ArrowLeftRight}
        title="No other environment to compare."
        description="Add another environment to this project to see a diff."
      />
    )
  const o = others.find((e) => e.id === other)
  return (
    <div className="diff">
      <div className="fieldset diffpick">
        <label htmlFor="diffwith" className="flabel">
          Compare with
        </label>
        <Select value={other} onValueChange={setOther}>
          <SelectTrigger id="diffwith" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {others.map((e) => (
                <SelectItem key={e.id} value={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <p className="meta">
        {o?.name} → {env.name} · values stay hidden
      </p>
      {failed ? (
        <EmptyState
          icon={AlertTriangle}
          title="This comparison couldn't be loaded."
          description="Try again in a moment."
        />
      ) : null}
      {rows?.length === 0 ? (
        <EmptyState
          icon={ArrowLeftRight}
          title="Neither environment has keys yet."
          description="Add keys to either one to compare them here."
        />
      ) : null}
      {rows?.map((r) => (
        <div className="kv diffrow" key={r.key}>
          <span
            className="mono"
            style={{ color: `var(--color-${MARK[r.mark]![1]})` }}
            aria-hidden="true"
          >
            {MARK[r.mark]![0]}
          </span>
          <span className="k" title={r.key}>
            {r.key}
          </span>
          <span className="meta">{r.mark}</span>
        </div>
      ))}
    </div>
  )
}

export function NotesTab({ env, projectName }: { env: Meta; projectName: string }) {
  const { items, open, startEdit } = useVaultStore()
  const notes = items
    .filter((m) => m.kind === 'note' && m.projectId === env.projectId)
    .sort((a, b) => Date.parse(b.updatedAt ?? '') - Date.parse(a.updatedAt ?? ''))
  const newNote = (
    <Button
      variant="outline"
      size="sm"
      className="max-w-full"
      onClick={() => startEdit({ kind: 'note', projectId: env.projectId })}
    >
      <Plus aria-hidden="true" />
      <span className="fv flex-1">New note in {projectName}</span>
    </Button>
  )
  if (!notes.length) {
    return (
      <EmptyState
        icon={FileText}
        title={`No notes for ${projectName} yet.`}
        description="Notes you write in this project show up here."
      >
        <Button
          variant="outline"
          onClick={() => startEdit({ kind: 'note', projectId: env.projectId })}
        >
          <Plus aria-hidden="true" />
          New note in {projectName}
        </Button>
      </EmptyState>
    )
  }
  return (
    <>
      <h2 className="nh">Notes for {projectName}</h2>
      {notes.map((n) => (
        <div className="nrow" key={n.id}>
          <FileText className="i" aria-hidden="true" />
          <span className="t" title={n.title}>
            {n.title}
          </span>
          <span className="meta">Edited {rel(n.updatedAt)}</span>
          <Button size="sm" onClick={() => open(n.id)} aria-label={`Open ${n.title}`}>
            Open
          </Button>
        </div>
      ))}
      <div className="nnew">{newNote}</div>
    </>
  )
}

export function MoveKeyDialog({
  env,
  keyName: openKey,
  onClose,
}: {
  env: Meta
  keyName: string | null
  onClose: () => void
}) {
  const { items, load } = useVaultStore()
  const targets = items.filter(
    (e) => e.kind === 'environment' && e.projectId === env.projectId && e.id !== env.id,
  )
  // Keep the last key while the dialog animates closed, so its title never loses the name.
  const [keyName, setKeyName] = useState(openKey)
  if (openKey && openKey !== keyName) setKeyName(openKey)
  const [to, setTo] = useState('')
  const [replaceAsk, setReplaceAsk] = useState(false)
  const { busy, error, setError, run, fail } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    if (!openKey) return
    setTo(targets[0]?.id ?? '')
    setError(null)
    setReplaceAsk(false)
  }, [openKey])
  const target = targets.find((t) => t.id === to)

  /** Moves the key; true once it has moved (the caller then closes), false if it stays open. */
  async function move(replace: boolean): Promise<boolean> {
    if (!keyName || !to) return false
    // Reload inside the task, so busy holds until the list shows the move.
    const r = await run(async () => {
      const r = await api.envMoveKey({
        from: env.id,
        to,
        key: keyName,
        ...(replace ? { replace: true as const } : {}),
      })
      if (r.ok) await load()
      return r
    })
    if (!r) return false
    if (!r.ok) {
      if (r.code === 'KEY_EXISTS' && !replace) {
        setReplaceAsk(true)
        return false
      }
      flushSync(() => {
        setReplaceAsk(false)
        fail(r)
      })
      focusFirstInvalid(form.current)
      return false
    }
    announce(`${keyName} moved to ${target?.name}.`)
    return true
  }

  return (
    <>
      <Dialog open={openKey !== null && !replaceAsk} onOpenChange={(o) => !o && !busy && onClose()}>
        <DialogContent>
          {/* contents: the form's children take the dialog's own 16px gap, with no second stack */}
          <form
            ref={form}
            className="contents"
            onSubmit={(e: FormEvent) => {
              e.preventDefault()
              void move(false).then((moved) => moved && onClose())
            }}
          >
            <DialogHeader>
              <DialogTitle titleText={`Move ${keyName ?? ''}`}>
                Move <span className="mono">{keyName}</span>
              </DialogTitle>
              <DialogDescription>
                Its value moves with it to another environment of this project and stays hidden.
              </DialogDescription>
            </DialogHeader>
            {targets.length ? (
              <div className="fieldset">
                <label htmlFor="moveto" className="flabel">
                  To environment
                </label>
                <Select value={to} onValueChange={setTo}>
                  <SelectTrigger id="moveto" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {targets.map((t) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.name}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                This project has no other environment.
              </p>
            )}
            <FormError message={error} />
            <DialogFooter>
              <DialogClose asChild>
                <Button variant="ghost" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" variant="default" disabled={busy || !to}>
                {busy ? 'Moving…' : 'Move'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={replaceAsk} onOpenChange={(o) => !o && !busy && setReplaceAsk(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle tone="warn" wrap>
              Replace <span className="mono">{keyName}</span> in {target?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              <span className="mono">{keyName}</span> is already in {target?.name}. Its current
              value there is replaced.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel autoFocus disabled={busy}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="default"
              disabled={busy}
              onClick={(e) => {
                // Stay open while it runs: closing first would flash the Move dialog back behind it.
                e.preventDefault()
                void move(true).then((moved) => {
                  if (!moved) return
                  setReplaceAsk(false)
                  onClose()
                })
              }}
            >
              {busy ? 'Replacing…' : 'Replace'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
