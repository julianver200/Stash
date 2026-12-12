// Page zoom on Windows and Linux (WCAG 1.4.4). Those windows have no native menu (window.ts), and the
// menu is what normally binds Ctrl+= / Ctrl+- / Ctrl+0, so main binds them itself. macOS keeps its
// app menu, whose View roles already do this.

/** Chromium zoom levels: each step of 1 is a factor of 1.2. Level 4 is about 207%. */
export const MIN_ZOOM_LEVEL = -2
export const MAX_ZOOM_LEVEL = 4
const STEP = 0.5

const clamp = (n: number) => Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, n))

/** The zoom level a key press asks for, or null when the press is not a zoom shortcut. */
export function nextZoomLevel(input: Electron.Input, level: number): number | null {
  // Ctrl only: this runs on Windows and Linux, where meta is the Super key and belongs to the OS.
  // These chords zoom even while Settings records a global shortcut, so they cannot be recorded.
  if (input.type !== 'keyDown' || !input.control || input.alt) return null
  if (input.key === '=' || input.key === '+' || input.code === 'NumpadAdd')
    return clamp(level + STEP)
  if (input.key === '-' || input.code === 'NumpadSubtract') return clamp(level - STEP)
  if (!input.shift && (input.code === 'Digit0' || input.code === 'Numpad0')) return 0
  return null
}

/** Binds the zoom shortcuts on a window's web contents. */
export function bindZoomKeys(contents: Electron.WebContents): void {
  contents.on('before-input-event', (event, input) => {
    const next = nextZoomLevel(input, contents.getZoomLevel())
    if (next === null) return
    event.preventDefault()
    contents.setZoomLevel(next)
  })
}
