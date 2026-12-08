import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from './settings-store'

const dir = () => mkdtempSync(join(tmpdir(), 'stash-settings-'))

describe('settings.json (ARCHITECTURE.md 8.6)', () => {
  it('a missing file gives the defaults: System theme, 5 min, launch at login off', () => {
    expect(loadSettings(join(dir(), 'settings.json'))).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toMatchObject({
      theme: 'system',
      autoLockMinutes: 5,
      launchAtLogin: false,
    })
  })

  it('round-trips, and the file is mode 0600 on POSIX', () => {
    const p = join(dir(), 'settings.json')
    saveSettings(p, { ...DEFAULT_SETTINGS, theme: 'dark', autoLockMinutes: 15 })
    expect(loadSettings(p)).toMatchObject({ theme: 'dark', autoLockMinutes: 15 })
    if (process.platform !== 'win32') expect(statSync(p).mode & 0o777).toBe(0o600)
  })

  it('a truncated or garbage file falls back to the defaults', () => {
    const p = join(dir(), 'settings.json')
    writeFileSync(p, '{"theme":"da')
    expect(loadSettings(p)).toEqual(DEFAULT_SETTINGS)
  })

  it('each invalid field falls back alone; valid fields are kept; values are clamped, not trusted', () => {
    const p = join(dir(), 'settings.json')
    writeFileSync(
      p,
      JSON.stringify({ theme: 'neon', autoLockMinutes: 999, launchAtLogin: true, extra: 'x' }),
    )
    expect(loadSettings(p)).toEqual({
      ...DEFAULT_SETTINGS,
      autoLockMinutes: 60,
      launchAtLogin: true,
    })
  })

  it('writes atomically: a crash after the temp write leaves the old file intact', () => {
    const d = dir()
    const p = join(d, 'settings.json')
    saveSettings(p, { ...DEFAULT_SETTINGS, theme: 'light' })
    writeFileSync(`${p}.tmp`, '{"theme":"da') // a write killed before its rename
    expect(loadSettings(p).theme).toBe('light')
    saveSettings(p, { ...DEFAULT_SETTINGS, theme: 'dark' })
    expect(JSON.parse(readFileSync(p, 'utf8')).theme).toBe('dark')
  })
})
