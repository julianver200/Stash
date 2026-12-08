// Settings (DESIGN.md components.settings; PRD AC-16, AC-27, AC-44): theme, auto-lock, global
// shortcut, launch at login. No cipher, KDF, network, or clipboard options exist.
import { useEffect, useState, type KeyboardEvent } from 'react'
import type { Settings as S } from '../../../shared/ipc/channels'
import { SecuritySection } from '../components/SecurityDialogs'
import { SettingGroup, SettingRow } from '../components/SettingRow'
import { Figure } from '../components/Figure'
import { Lock, Power } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { announce, api } from '../lib/api'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

const NOTICE: Record<string, string> = {
  'wayland-hotkey':
    'On Wayland, your desktop may not let apps register a global shortcut. Stash works without it; use Ctrl+K inside Stash.',
  'hotkey-failed': "The global shortcut couldn't be registered. Choose a different shortcut.",
  'gnome-tray':
    "Your desktop doesn't show tray icons, so closing the window locks Stash and keeps it running. Quit here to close it completely.",
  'linux-screen-lock':
    "Linux doesn't tell apps when the screen locks, so Stash locks on idle and on suspend.",
}

type SetKey = 'theme' | 'autoLockMinutes' | 'launchAtLogin'
const SET_FAILED = "Couldn't save this setting, so it's back to how it was. Try again."

const pretty = (a: string) => a.replace('CommandOrControl', 'Ctrl').replace(/\+/g, ' + ')

/** Turns a key press into an Electron accelerator; null while only modifiers are held. */
function accelerator(e: KeyboardEvent): string | null {
  const mods = [
    e.ctrlKey || e.metaKey ? 'CommandOrControl' : null,
    e.altKey ? 'Alt' : null,
    e.shiftKey ? 'Shift' : null,
  ].filter(Boolean)
  const k = e.key
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return null
  const key = k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k.replace(/^Arrow/, '')
  if (!mods.length) return null
  return [...mods, key].join('+')
}

export function Settings() {
  const [s, setS] = useState<S | null>(null)
  const [notices, setNotices] = useState<string[]>([])
  const [minutes, setMinutes] = useState('5')
  const [minErr, setMinErr] = useState<string | null>(null)
  const [recording, setRecording] = useState(false)
  const [hkErr, setHkErr] = useState<string | null>(null)
  // A refused save says so under its own row, then the control rolls back (#19).
  const [rowErr, setRowErr] = useState<Partial<Record<SetKey, string>>>({})

  async function refresh() {
    const r = await api.settingsGet({})
    if (r.ok) {
      setS(r.data)
      setMinutes(String(r.data.autoLockMinutes))
    }
    const n = await api.appPlatformNotices({})
    if (n.ok) setNotices(n.data.notices)
  }
  useEffect(() => {
    void refresh()
  }, [])

  if (!s) return <main className="detail" aria-label="Settings" />

  const set = async (patch: Partial<Pick<S, SetKey>>) => {
    // Show the change at once; roll back if main refuses it, saying so under the row.
    const before = s
    const keys = Object.keys(patch) as SetKey[]
    const clear = (msg?: string) =>
      setRowErr((e) => ({ ...e, ...Object.fromEntries(keys.map((k) => [k, msg])) }))
    // Functional updates, and roll back only the keys this patch set, so a setting saved meanwhile stays.
    setS((cur) => cur && { ...cur, ...patch })
    const r = await api.settingsSet(patch)
    if (r.ok) {
      clear()
      announce('Setting saved.')
      return
    }
    clear(SET_FAILED)
    const undo = Object.fromEntries(keys.map((k) => [k, before[k]])) as Partial<S>
    setS((cur) => cur && { ...cur, ...undo })
    if (patch.autoLockMinutes !== undefined) setMinutes(String(before.autoLockMinutes))
  }
  const rowNote = (k: SetKey) =>
    rowErr[k] ? (
      <span className="errt" id={`${k}-err`} role="alert">
        {rowErr[k]}
      </span>
    ) : null
  const describedBy = (k: SetKey) => (rowErr[k] ? `${k}-err` : undefined)

  async function saveMinutes() {
    const n = Number(minutes)
    if (!Number.isInteger(n) || n < 1 || n > 60) {
      setMinErr('Choose a whole number from 1 to 60.')
      return
    }
    setMinErr(null)
    if (n !== s!.autoLockMinutes) await set({ autoLockMinutes: n })
  }

  async function record(e: KeyboardEvent<HTMLButtonElement>) {
    if (!recording) return
    e.preventDefault()
    if (e.key === 'Escape') {
      setRecording(false)
      return
    }
    const a = accelerator(e)
    if (!a) return
    setRecording(false)
    const r = await api.hotkeySet({ accelerator: a })
    if (r.ok) {
      setHkErr(null)
      await refresh()
      announce(`Global shortcut set to ${pretty(a)}.`)
    } else {
      setHkErr(
        r.code === 'HOTKEY_CONFLICT'
          ? `${pretty(a)} is used by another app. Choose a different shortcut.`
          : `${pretty(a)} can't be used as a shortcut.`,
      )
    }
  }

  const hotkeyNotices = notices.filter((n) => n === 'wayland-hotkey' || n === 'hotkey-failed')
  return (
    <main className="detail settings" aria-label="Settings">
      <div className="phead vhead">
        <div className="dh vh">
          <h1>Settings</h1>
        </div>
      </div>
      <div className="body sbody">
        <SecuritySection
          lead={
            <>
              <SettingRow
                label="Lock now"
                description={
                  <>
                    Closes the vault until you enter your master password.{' '}
                    <span className="whitespace-nowrap">
                      <Kbd>Ctrl</Kbd> <Kbd>Shift</Kbd> <Kbd>L</Kbd>
                    </span>
                  </>
                }
              >
                <Button onClick={() => void api.vaultLock({})}>
                  <Lock aria-hidden="true" />
                  Lock now
                </Button>
              </SettingRow>
              <SettingRow
                label="Auto-lock"
                htmlFor="autolock"
                description={
                  <>
                    Lock after this many idle minutes, from <Figure value={1} /> to{' '}
                    <Figure value={60} />.
                  </>
                }
                notes={
                  <>
                    {minErr ? (
                      <span className="errt" id="minerr">
                        {minErr}
                      </span>
                    ) : (
                      rowNote('autoLockMinutes')
                    )}
                    {notices.includes('linux-screen-lock') ? (
                      <span className="snote">{NOTICE['linux-screen-lock']}</span>
                    ) : null}
                  </>
                }
              >
                <div className="inline">
                  <input
                    id="autolock"
                    className={`in num mono${minErr ? ' err' : ''}`}
                    type="number"
                    min={1}
                    max={60}
                    value={minutes}
                    aria-invalid={minErr ? true : undefined}
                    aria-describedby={minErr ? 'minerr' : describedBy('autoLockMinutes')}
                    onChange={(e) => setMinutes(e.target.value)}
                    onBlur={() => void saveMinutes()}
                    onKeyDown={(e) => e.key === 'Enter' && void saveMinutes()}
                  />
                  <span className="text-muted-foreground">minutes</span>
                </div>
              </SettingRow>
            </>
          }
          appearance={
            <SettingGroup
              id="sapp"
              title="Appearance"
              description="How Stash looks on this device."
            >
              <SettingRow
                label="Theme"
                htmlFor="theme"
                description="System follows your desktop's light or dark setting."
                notes={rowNote('theme')}
              >
                <Select value={s.theme} onValueChange={(v) => void set({ theme: v as S['theme'] })}>
                  <SelectTrigger
                    id="theme"
                    className="w-40"
                    aria-describedby={describedBy('theme')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="system">System</SelectItem>
                      <SelectItem value="light">Light</SelectItem>
                      <SelectItem value="dark">Dark</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </SettingRow>
            </SettingGroup>
          }
          system={
            <SettingGroup
              id="ssys"
              title="System"
              description="How Stash starts, opens, and quits on this computer."
            >
              <SettingRow
                label="Global shortcut"
                labelId="hklabel"
                description="Opens Stash and its search from any app."
                notes={
                  <>
                    {hkErr ? (
                      <span className="errt" id="hkerr">
                        {hkErr}
                      </span>
                    ) : null}
                    {hotkeyNotices.map((n) => (
                      <span key={n} className="snote">
                        {NOTICE[n]}
                      </span>
                    ))}
                  </>
                }
              >
                <button
                  type="button"
                  className={`in hotkey mono${hkErr ? ' err' : ''}`}
                  aria-labelledby="hklabel hkval"
                  aria-describedby={hkErr ? 'hkerr' : undefined}
                  onClick={() => setRecording(true)}
                  onKeyDown={(e) => void record(e)}
                  onBlur={() => setRecording(false)}
                >
                  <span id="hkval">{recording ? 'Press the new shortcut…' : pretty(s.hotkey)}</span>
                </button>
              </SettingRow>
              <SettingRow
                label="Launch at login"
                htmlFor="login"
                description="Starts Stash, locked, when you sign in to this computer."
                notes={rowNote('launchAtLogin')}
              >
                <Switch
                  id="login"
                  aria-describedby={describedBy('launchAtLogin')}
                  checked={s.launchAtLogin}
                  onCheckedChange={(c) => void set({ launchAtLogin: c })}
                />
              </SettingRow>
              <SettingRow
                label="Quit Stash"
                description="Locks the vault and closes Stash completely."
                notes={
                  notices.includes('gnome-tray') ? (
                    <span className="snote">{NOTICE['gnome-tray']}</span>
                  ) : null
                }
              >
                <Button onClick={() => void api.appQuit({})}>
                  <Power aria-hidden="true" />
                  Quit
                </Button>
              </SettingRow>
            </SettingGroup>
          }
        />
      </div>
    </main>
  )
}
