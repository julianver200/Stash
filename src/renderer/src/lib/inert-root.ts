// Radix menus, selects, dialogs, and sheets hide the rest of the page with aria-hidden while they are
// open, but aria-hidden alone leaves its controls focusable (axe aria-hidden-focus, WCAG 4.1.2).
// Mirroring it as `inert` takes the hidden page out of the tab order and the pointer path too.
//
// Only while an overlay is open, though: Radix keeps aria-hidden until the closing overlay has finished
// its exit animation, and an inert root would drop focus moved back into the page in that window
// (Ctrl+K → Discard focuses the search while the sheet is still sliding out).

const OPEN_OVERLAY =
  '[data-state="open"]:is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"])'

export function mirrorAriaHiddenAsInert(root: HTMLElement): () => void {
  const sync = () => {
    const hidden = root.getAttribute('aria-hidden') === 'true'
    const open =
      hidden && [...document.querySelectorAll(OPEN_OVERLAY)].some((el) => !root.contains(el))
    if (root.inert !== open) root.inert = open
  }
  const observer = new MutationObserver(sync)
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-hidden', 'data-state'],
  })
  sync()
  return () => observer.disconnect()
}
