// Small pure helpers for form fields, kept apart from React so they are unit-tested.

/** The main-process limit on a login or note title (src/shared/ipc/schemas.ts `Title`). */
export const TITLE_MAX = 256

/** The password generator's length range (DESIGN.md password generator, AC-19). */
export const GEN_MIN = 8
export const GEN_MAX = 128
export const GEN_LENGTH_ERROR = `Choose a length from ${GEN_MIN} to ${GEN_MAX}.`

/** The generator's length as typed: a whole number in range, or the field error to show (#14). */
export function parseGenLength(raw: string): { length: number } | { error: string } {
  const t = raw.trim()
  if (!/^\d+$/.test(t)) return { error: GEN_LENGTH_ERROR }
  const n = Number(t)
  return n >= GEN_MIN && n <= GEN_MAX ? { length: n } : { error: GEN_LENGTH_ERROR }
}

/** The full-pane editors' Esc (#26): an Esc no inner control handled (an open Select or dialog
 *  marks its own) cancels, through the caller's guard. */
export function escCancels(cancel: () => void) {
  return (e: { key: string; defaultPrevented: boolean; preventDefault(): void }) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return
    e.preventDefault()
    cancel()
  }
}

/** An `aria-describedby` value from the ids rendered right now; undefined when there are none (#28). */
export function describedBy(...ids: (string | false | null | undefined)[]): string | undefined {
  const list = ids.filter((x): x is string => Boolean(x))
  return list.length ? list.join(' ') : undefined
}
