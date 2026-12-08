import { describe, expect, it } from 'vitest'
import { platformNotices } from './notices'

describe('platform notices', () => {
  it('Linux always notes screen lock; Wayland and GNOME add their gaps', () => {
    expect(
      platformNotices(
        { XDG_SESSION_TYPE: 'x11', XDG_CURRENT_DESKTOP: 'X-Cinnamon' },
        'linux',
        false,
      ),
    ).toEqual(['linux-screen-lock'])
    expect(
      platformNotices(
        { XDG_SESSION_TYPE: 'wayland', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' },
        'linux',
        true,
      ),
    ).toEqual(['wayland-hotkey', 'gnome-tray', 'linux-screen-lock'])
  })
  it('a failed hotkey is reported on any platform', () => {
    expect(platformNotices({}, 'win32', true)).toEqual(['hotkey-failed'])
    expect(platformNotices({}, 'darwin', false)).toEqual([])
  })
})
