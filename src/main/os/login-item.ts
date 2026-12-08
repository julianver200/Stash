// Launch at login (PRD AC-44; off on a new install). macOS and Windows use Electron's login-item
// API; Linux has none, so a packaged build writes an XDG autostart entry. A dev or test build
// never touches the user's autostart.
import { app } from 'electron'
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'

/** Desktop Entry spec: inside double quotes, escape " ` $ \ with a backslash; % becomes %%. */
export function desktopExecQuote(path: string): string {
  if (/[\x00-\x1f\x7f]/.test(path)) throw new Error('control character in path')
  return '"' + path.replace(/[\\"`$]/g, (c) => `\\${c}`).replace(/%/g, '%%') + '"'
}

export function desktopEntry(exec: string): string {
  return `[Desktop Entry]\nType=Application\nName=Stash\nExec=${desktopExecQuote(exec)}\nX-GNOME-Autostart-enabled=true\n`
}

export function setLaunchAtLogin(on: boolean): void {
  if (process.platform === 'darwin' || process.platform === 'win32') {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: on })
    return
  }
  if (!app.isPackaged) return
  // The spec says a relative XDG_CONFIG_HOME is invalid and must be ignored.
  const xdg = process.env['XDG_CONFIG_HOME']
  const base = xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.config')
  const dir = join(base, 'autostart')
  const file = join(dir, 'stash.desktop')
  if (!on) {
    rmSync(file, { force: true })
    return
  }
  mkdirSync(dir, { recursive: true })
  const entry = desktopEntry(process.env['APPIMAGE'] ?? process.execPath)
  // Write a fresh file and rename it over the old one: no symlink is followed, the mode is set.
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, entry, { mode: 0o644, flag: 'wx' })
  renameSync(tmp, file)
}
