// The auto-lock warning (PRD AC-14; DESIGN.md auto-lock-warning). Any input hides it, since input
// resets the OS idle time main measures; Keep unlocked also resets main's timer explicitly.
import { AlertTriangle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { api } from '../lib/api'

export function AutolockBar() {
  const [left, setLeft] = useState(0)
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    const off = window.stashApi.onAutolockWarning(({ secondsLeft, dirty: d }) => {
      setLeft(secondsLeft)
      setDirty(d)
    })
    const t = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000)
    // Input elsewhere hides the bar; input on the bar itself is its own (Keep unlocked). Any key,
    // Tab included, resets main's idle timer, so the bar must hide on it: a countdown left on screen
    // after a keypress would warn of a lock that is no longer coming. A keyboard user therefore
    // needs no button: pressing any key is "keep unlocked" (#22).
    const reset = (e: Event) => {
      if ((e.target as Element | null)?.closest?.('.autolock')) return
      setLeft(0)
    }
    window.addEventListener('keydown', reset, true)
    window.addEventListener('pointerdown', reset, true)
    return () => {
      off()
      window.clearInterval(t)
      window.removeEventListener('keydown', reset, true)
      window.removeEventListener('pointerdown', reset, true)
    }
  }, [])
  if (left <= 0) return null
  // Portaled into the open editor sheet when one is top-most, so the bar sits outside the
  // aria-hidden the modal puts on the rest and screen readers hear it (#22); else
  // into body. Not into a centred dialog: its translate makes it the containing block of a fixed bar.
  return createPortal(
    <div className="bar autolock" role="status">
      <AlertTriangle className="i" aria-hidden="true" />
      <span>
        {dirty ? (
          <>
            Locking in <span className="mono">{left}</span> s. Unsaved changes will be lost.
          </>
        ) : (
          <>
            Stash locks in <span className="mono">{left}</span> s.
          </>
        )}
      </span>
      <Button
        size="sm"
        className="ml-auto"
        onClick={() => {
          void api.appKeepUnlocked({})
          setLeft(0)
        }}
      >
        Keep unlocked
      </Button>
    </div>,
    barHost(),
  )
}

/**
 * The top-most open modal, if it is an editor sheet; else body. Read at render: opening or closing a
 * modal takes input, which hides the bar. The host is re-read on every render, and the 1 s countdown
 * interval re-renders the bar, so a bar left in a sheet that has since closed moves to body within 1 s.
 */
function barHost(): HTMLElement {
  const open = document.querySelectorAll<HTMLElement>(
    '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
  )
  const top = open[open.length - 1]
  return top?.dataset['slot'] === 'sheet-content' ? top : document.body
}
