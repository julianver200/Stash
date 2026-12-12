import { useEffect, useState } from 'react'

export interface Held<T> {
  key: string
  value: T
}

/**
 * What a lingering element shows: the live value; else, while it exits, the held value, but only if
 * it was held for this same key. A cell reused for another entry (login A to login B) never draws
 * the previous entry's secret, not even for the length of the exit.
 */
export function lingerView<T>(
  value: T | null | undefined,
  key: string,
  held: Held<T> | null,
): { value: T | null; leaving: boolean } {
  if (value != null) return { value, leaving: false }
  if (held != null && held.key === key) return { value: held.value, leaving: true }
  return { value: null, leaving: false }
}

/** Whether the held value must be replaced by the live one. */
export const mustHold = <T>(value: T | null | undefined, key: string, held: Held<T> | null) =>
  value != null && (held == null || held.value !== value || held.key !== key)

/**
 * Keeps the last non-null value for `ms` after the value goes null, so an element can play its exit
 * (DESIGN.md Motion: the frost settles back, the clipboard pill fades) before it unmounts. While
 * `leaving` is true the caller renders the old value aria-hidden; it is dropped when the time is up.
 * `key` names what the value belongs to (a reveal key); a held value never shows under another key.
 */
export function useLinger<T>(value: T | null | undefined, ms: number, key = '') {
  const [held, setHeld] = useState<Held<T> | null>(value != null ? { key, value } : null)
  // Stored from the current render, React's documented pattern for state derived from a prop.
  if (mustHold(value, key, held)) setHeld({ key, value: value as T })

  useEffect(() => {
    if (value != null || held == null) return
    const t = window.setTimeout(() => setHeld(null), ms)
    return () => window.clearTimeout(t)
  }, [value, held, ms])

  return lingerView(value, key, held)
}
