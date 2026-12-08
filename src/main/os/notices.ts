// Platform gaps Settings states (ARCHITECTURE.md section 11, Linux desktop gaps; PRD AC-16).
export type Notice = 'wayland-hotkey' | 'gnome-tray' | 'linux-screen-lock' | 'hotkey-failed'

export function platformNotices(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  hotkeyFailed: boolean,
): Notice[] {
  const out: Notice[] = []
  if (platform === 'linux') {
    if ((env['XDG_SESSION_TYPE'] ?? '').toLowerCase() === 'wayland') out.push('wayland-hotkey')
    if (/gnome/i.test(env['XDG_CURRENT_DESKTOP'] ?? '')) out.push('gnome-tray')
    out.push('linux-screen-lock')
  }
  if (hotkeyFailed && !out.includes('wayland-hotkey')) out.push('hotkey-failed')
  return out
}
