// One submit guard for every editor, sheet, and dialog (AC-14): a second run while one is in
// flight is ignored, `busy` drives the disabled button and the close guard, and an `ok: false`
// reply becomes one sentence in the Voice of DESIGN.md, shown by `FormError` (never in a field
// that is not at fault).
import { useCallback, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { ErrorCode, Reply } from '../../../shared/ipc/errors'

/** The copy for each failure a form can meet; a caller passes overrides for its own context. */
export const ERROR_COPY: Partial<Record<ErrorCode, string>> = {
  BUSY: 'Stash is still finishing the last change. Try again in a moment.',
  RATE_LIMITED: 'Too many requests at once. Wait a moment, then try again.',
  LOCKED: 'Stash locked before this was saved. Unlock and try again.',
  NOT_FOUND: 'This entry no longer exists. It may have been deleted.',
  CORRUPT_ENTRY: "This entry couldn't be decrypted, so it can't be changed.",
  IO: "Stash couldn't write to the vault file. Check the disk has space, then try again.",
  FILE_TOO_LARGE: 'That file is too large to read.',
  INVALID_INPUT: "Something in this form isn't valid. Check the fields and try again.",
}
const FALLBACK = "That didn't work. Nothing was changed. Try again."

export function errorCopy(code: ErrorCode, overrides?: Partial<Record<ErrorCode, string>>): string {
  return overrides?.[code] ?? ERROR_COPY[code] ?? FALLBACK
}

/** Unlock and Recovery's BUSY: announced, not shown as an error, since nothing failed (#29). */
export const STILL_WORKING = 'Stash is still working. Try again in a moment.'

/**
 * The copy shown when a call has not answered in time. The call is not abandoned: it finishes on
 * its own (and its flow completes), so the copy never invites a second submit that could duplicate it.
 */
export const SLOW_COPY =
  'This is taking longer than usual. Stash finishes it on its own; you can close this.'

export interface Submitter {
  /** True from start until the task settles, even after a timeout: no second run can start. */
  readonly pending: () => boolean
  /** Runs `task` unless one is already pending; resolves to its result, or undefined if skipped. */
  run<R>(task: () => Promise<R>): Promise<R | undefined>
}

/**
 * The framework-free core of `useSubmit`, so the guard is unit-tested without a renderer.
 * `onBusy(true)` at start; `onBusy(false)` when the task settles or, if it outlives `timeoutMs`,
 * at the timeout together with `onTimeout`, so the UI can be closed and is never trapped by a hung
 * call. The task itself is never abandoned: further runs stay ignored until it settles, and `run`
 * resolves with its real result, so a slow save completes its flow instead of inviting a duplicate.
 */
export function createSubmitter(
  onBusy: (busy: boolean) => void,
  onTimeout: () => void,
  timeoutMs = 20_000,
): Submitter {
  let pending = false
  return {
    pending: () => pending,
    async run<R>(task: () => Promise<R>): Promise<R | undefined> {
      if (pending) return undefined
      pending = true
      onBusy(true)
      let released = false
      const timer = setTimeout(() => {
        released = true
        onBusy(false)
        onTimeout()
      }, timeoutMs)
      try {
        return await task()
      } finally {
        clearTimeout(timer)
        pending = false
        if (!released) onBusy(false)
      }
    },
  }
}

/**
 * `run` guards a submit; `fail(reply)` turns an `ok: false` reply into form-level copy;
 * `busy` disables the submit and blocks Cancel, Esc, and outside-click while true.
 */
export function useSubmit(timeoutMs?: number) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<Submitter | null>(null)
  if (!ref.current) ref.current = createSubmitter(setBusy, () => setError(SLOW_COPY), timeoutMs)
  const submitter = ref.current
  const run = useCallback(
    <R>(task: () => Promise<R>) => {
      setError(null)
      return submitter.run(task)
    },
    [submitter],
  )
  const fail = useCallback((r: Reply<unknown>, overrides?: Partial<Record<ErrorCode, string>>) => {
    if (!r.ok) setError(errorCopy(r.code, overrides))
  }, [])
  return { busy, error, setError, run, fail }
}

/** Moves focus to the first invalid field in `form`, or to its form error; true if it moved. */
export function focusFirstInvalid(form: HTMLElement | null): boolean {
  const target =
    form?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
    form?.querySelector<HTMLElement>('[data-form-error]')
  target?.focus()
  return Boolean(target)
}

/**
 * Shows a failed submit's errors and moves focus to the first one (#10): `update` sets the error
 * state, which is rendered at once so the invalid field or form error exists when focus moves.
 */
export function showErrors(form: HTMLElement | null, update: () => void): void {
  flushSync(update)
  focusFirstInvalid(form)
}
