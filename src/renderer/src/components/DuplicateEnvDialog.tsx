// Duplicate environment dialog (DESIGN.md duplicate; PRD AC-62).
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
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
import type { Meta } from '../../../shared/ipc/meta'
import { announce } from '../lib/api'
import { showErrors, useSubmit } from '../lib/useSubmit'
import { useVaultStore } from '../stores/useVaultStore'
import { FormError } from './FormError'
import { TextField } from './TextField'

const ENV_NAME_MAX = 64

export function DuplicateEnvDialog({
  env,
  open,
  onClose,
  onDone,
}: {
  env: Meta | null
  open: boolean
  onClose: () => void
  onDone: (newId: string) => void
}) {
  const [name, setName] = useState('')
  const [copyValues, setCopyValues] = useState(false)
  const [nameErr, setNameErr] = useState<string | null>(null)
  const { busy, error, setError, run, fail } = useSubmit()
  const form = useRef<HTMLFormElement>(null)
  const copyId = useId()

  useEffect(() => {
    if (!open || !env) return
    setName(`${env.name ?? 'Environment'} (copy)`)
    setCopyValues(false)
    setNameErr(null)
    setError(null)
  }, [open, env?.id, env?.name, setError])

  async function duplicate(e: FormEvent) {
    e.preventDefault()
    if (!env) return
    const trimmed = name.trim()
    if (!trimmed) {
      return showErrors(form.current, () => setNameErr('Name the environment.'))
    }
    if (trimmed.length > ENV_NAME_MAX) {
      return showErrors(form.current, () => setNameErr(`Use ${ENV_NAME_MAX} characters or fewer.`))
    }
    setNameErr(null)
    const r = await run(async () => {
      const res = await window.stashApi.envDuplicate({
        id: env.id,
        name: trimmed,
        copyValues,
      })
      if (res.ok) await useVaultStore.getState().load()
      return res
    })
    if (!r) return
    if (!r.ok) {
      return showErrors(form.current, () =>
        r.code === 'NAME_TAKEN'
          ? setNameErr(`This project already has an environment named ${trimmed}.`)
          : fail(r),
      )
    }
    announce(`Environment ${trimmed} created.`)
    onClose()
    onDone(r.data.id)
  }

  return (
    <Dialog open={open && env !== null} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent>
        {/* contents: the form's children take the dialog's own 16px gap, with no second stack */}
        <form ref={form} onSubmit={(e) => void duplicate(e)} className="contents">
          <DialogHeader>
            <DialogTitle>Duplicate environment</DialogTitle>
            <DialogDescription>
              Create a copy of {env?.name ?? 'this environment'} in the same project.
            </DialogDescription>
          </DialogHeader>
          <TextField
            label="Environment name"
            placeholder="e.g. qa"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameErr(null)
            }}
            error={nameErr}
            autoFocus
          />
          <div className="flex flex-col gap-1">
            <label
              htmlFor={copyId}
              className="flex cursor-pointer items-center gap-2 text-data text-foreground"
            >
              <input
                id={copyId}
                type="checkbox"
                className="size-4 rounded-sm border border-input accent-primary"
                checked={copyValues}
                onChange={(e) => setCopyValues(e.target.checked)}
              />
              <span>Also copy values</span>
            </label>
            <span className="text-meta text-muted-foreground">
              Leave unchecked to copy only the key names with empty values.
            </span>
          </div>
          <FormError message={error} />
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" variant="default" disabled={busy || !env}>
              {busy ? 'Duplicating…' : 'Duplicate'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
