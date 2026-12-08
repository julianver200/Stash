/**
 * Returns focus after a dialog that no trigger owns (it opened from a menu or a row action): to the
 * element that had focus when it opened if that is still on screen, else to the list or the view's h1.
 */
export function returnFocus(to: HTMLElement | null) {
  if (to?.isConnected && to !== document.body) return to.focus()
  const fallback = document.querySelector<HTMLElement>('#results') ?? document.querySelector('h1')
  // #results already has tabIndex 0; anything else without one gets -1 so focus() lands.
  if (fallback && !fallback.hasAttribute('tabindex')) fallback.tabIndex = -1
  fallback?.focus()
}
