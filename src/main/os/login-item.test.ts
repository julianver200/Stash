import { describe, expect, it } from 'vitest'
import { desktopEntry, desktopExecQuote } from './login-item'

describe('XDG autostart entry (Stage 6 review)', () => {
  it('escapes ", `, $, \\ and % in Exec, per the desktop-entry spec', () => {
    expect(desktopExecQuote('/opt/My "Stash"/$x`y\\z%')).toBe(
      '"/opt/My \\"Stash\\"/\\$x\\`y\\\\z%%"',
    )
  })
  it('refuses control characters, so a path cannot inject keys', () => {
    expect(() => desktopEntry('/tmp/a\nX-Evil=1')).toThrow()
  })
  it('writes a minimal entry', () => {
    expect(desktopEntry('/opt/Stash/stash')).toBe(
      '[Desktop Entry]\nType=Application\nName=Stash\nExec="/opt/Stash/stash"\nX-GNOME-Autostart-enabled=true\n',
    )
  })
})
