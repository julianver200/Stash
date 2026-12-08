// Thin typed access to window.stashApi. Every call resolves to a Reply; nothing throws.
import type { Reply } from '../../../shared/ipc/errors'

export const api = window.stashApi

export const has = (method: string): boolean => method in window.stashApi

export type { Reply }

/** Announces through the one persistent live region (DESIGN.md, Accessibility patterns). */
export function announce(message: string): void {
  const el = document.getElementById('live')
  if (!el) return
  el.textContent = ''
  window.setTimeout(() => {
    el.textContent = message
  }, 30)
}

/** Calls a channel that a later stage adds; a no-op until that stage exists. */
export function callIf(method: string, input: unknown): void {
  const fn = (window.stashApi as unknown as Record<string, ((i: unknown) => unknown) | undefined>)[
    method
  ]
  if (fn) void fn(input)
}
