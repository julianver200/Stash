// Binds each channel to its service call. One place, so the catalog test can check coverage.
import { nativeTheme } from 'electron'
import type { Settings } from '../shared/ipc/channels'
import type { ClipboardGuard } from './clipboard/guard'
import { AppError, type Gateway } from './ipc/gateway'
import type { VaultService } from './session/vault-service'
import { parseDotenv } from './env/dotenv'
import { formatDotenv } from './env/format'
import { generate } from './generator/generator'
import { ratePassword } from './generator/strength'
import { codeBlock, linkUrl, parseMarkdown } from '../shared/markdown/parse'
import { saveSettings } from './settings/settings-store'
import { parseTotp, totpAt } from './totp/totp'
import type { EnvSecret, LoginSecret, NoteSecret } from './vault/items'
import type { ItemStore } from './vault/store'

export interface HandlerDeps {
  vault: VaultService
  settings: () => Settings
  setSettings: (s: Settings) => void
  settingsPath: string
  clipboard: ClipboardGuard
  keepUnlocked: () => void
  /** Quits the app; before-quit runs the full lock. */
  quit: () => void
  rebindHotkey: (accelerator: string) => 'ok' | 'conflict' | 'invalid'
  notices: () => ('wayland-hotkey' | 'gnome-tray' | 'linux-screen-lock' | 'hotkey-failed')[]
  setLaunchAtLogin: (on: boolean) => void
  themeChanged: () => void
  /** Main owns every file dialog; paths never reach the renderer (ipc.md Data). */
  saveDialog: () => Promise<string | null>
  openDialog: () => Promise<string | null>
}

export const REVEAL_SECONDS = 12

type FieldName = 'password' | 'username' | 'url' | 'notes' | 'totp' | 'value' | 'body'

/**
 * Resolves one field of one entry, in main. Only fields that are text a person can read come back;
 * a TOTP secret never does (AC-18), and a whole note body is never copied (ipc.md entry:copy).
 */
function fieldValue(store: ItemStore, id: string, field: FieldName, key?: string): string {
  const m = store.get(id)
  if (!m) throw new AppError(store.has(id) ? 'CORRUPT_ENTRY' : 'NOT_FOUND')
  if (m.kind === 'login') {
    if (field === 'username') return m.username
    if (field === 'url') return m.url
    const s = store.readSecret(id) as LoginSecret
    if (field === 'password') return s.password
    if (field === 'notes') return s.notes
    // The current code only; the TOTP secret itself never leaves main (AC-18).
    if (field === 'totp') {
      if (!s.totp) throw new AppError('NOT_FOUND')
      return totpAt(s.totp, Date.now()).code
    }
  }
  if (m.kind === 'environment' && field === 'value') {
    if (!key) throw new AppError('INVALID_INPUT')
    const { values } = store.readSecret(id) as EnvSecret
    if (!Object.hasOwn(values, key)) throw new AppError('NOT_FOUND')
    return values[key]!
  }
  if (m.kind === 'note' && field === 'body') return (store.readSecret(id) as NoteSecret).body
  throw new AppError('INVALID_INPUT')
}

export function registerHandlers(g: Gateway, d: HandlerDeps): void {
  g.register('vault:status', () => d.vault.status())
  g.register('vault:create', ({ password }) => d.vault.create(password))
  g.register('vault:confirm-recovery', ({ groups }) => {
    d.vault.confirmRecovery(groups)
    return {}
  })
  g.register('vault:cancel-pending', () => {
    d.vault.cancelPending()
    return {}
  })
  g.register('vault:unlock', async ({ password }) => {
    await d.vault.unlock(password)
    return {}
  })
  g.register('vault:lock', () => {
    d.vault.lock('manual')
    return {}
  })
  g.register('entry:list', () => d.vault.listEntries())
  g.register('entry:reveal', ({ id, field, key, historyIndex }) => {
    const store = d.vault.items()
    if (historyIndex !== undefined) {
      if (field !== 'password' && field !== 'totp' && field !== 'value') {
        throw new AppError('INVALID_INPUT')
      }
      return {
        value: store.readHistoryValue(id, field, historyIndex, key),
        hidesInSeconds: REVEAL_SECONDS,
      }
    }
    return {
      value: fieldValue(store, id, field, key),
      hidesInSeconds: REVEAL_SECONDS,
    }
  })
  g.register('entry:copy', async ({ id, field, key, part, historyIndex }) => {
    const store = d.vault.items()
    let value: string
    if (historyIndex !== undefined) {
      if (part || (field !== 'password' && field !== 'totp' && field !== 'value')) {
        throw new AppError('INVALID_INPUT')
      }
      value = store.readHistoryValue(id, field, historyIndex, key)
    } else if (field === 'body') {
      // A whole note body is never copied: only one code block or one link URL (AC-23, AC-36).
      if (!part) throw new AppError('INVALID_INPUT')
      const blocks = parseMarkdown(fieldValue(store, id, 'body'))
      const v = part.kind === 'code' ? codeBlock(blocks, part.index) : linkUrl(blocks, part.index)
      if (v === null) throw new AppError('NOT_FOUND')
      value = v
    } else {
      if (part || field === 'notes') throw new AppError('INVALID_INPUT')
      value = fieldValue(store, id, field, key)
    }
    await d.clipboard.copy(value)
    try {
      store.markCopied(id)
    } catch {
      // The copy happened; a failed Recent stamp must not report it as failed.
    }
    return { clearsInSeconds: 30 }
  })
  g.register('project:save', (i) => ({ id: d.vault.items().saveProject(i) }))
  g.register('env:save', (i) => ({ id: d.vault.items().saveEnv(i) }))
  g.register('login:save', (i) => {
    // A 2FA secret or otpauth:// URI is parsed in main; an invalid one saves nothing.
    let totp: ReturnType<typeof parseTotp> | null | undefined
    if (i.totp === null) totp = null
    else if (i.totp) {
      totp = parseTotp(i.totp.uri)
      if (!totp) throw new AppError('INVALID_INPUT')
    }
    const { id, title, username, url, password, notes, expiresAt } = i
    const savedId = d.vault
      .items()
      .saveLogin({ id, title, username, url, password, notes, totp, expiresAt })
    d.vault.refreshPasswordAudit([savedId])
    return { id: savedId }
  })
  g.register('note:save', (i) => ({ id: d.vault.items().saveNote(i) }))
  g.register('env:paste-preview', ({ text }) => {
    // KEY names and warnings only; values stay in main (rules.md, Secrets in the renderer).
    const { rows, warnings } = parseDotenv(text)
    return { keys: rows.map((r) => r.key), count: rows.length, warnings }
  })
  g.register('env:import-paste', ({ id, text }) => {
    const { rows, warnings } = parseDotenv(text)
    const { saved } = d.vault.items().importPaste(id, rows)
    return { saved, skipped: warnings.filter((w) => w.code !== 'DUPLICATE').length }
  })
  g.register('env:copy-as-dotenv', async ({ id, confirmed }) => {
    const store = d.vault.items()
    const env = store.get(id)
    if (!env || env.kind !== 'environment')
      throw new AppError(store.has(id) ? 'CORRUPT_ENTRY' : 'NOT_FOUND')
    const rows = store.envRows(id)
    // AC-30: a prod environment (built-in prod, or a name starting "prod") asks first.
    if (/^prod/i.test(env.name) && !confirmed) {
      throw new AppError('NEEDS_CONFIRM', { keyCount: rows.length })
    }
    await d.clipboard.copy(formatDotenv(rows))
    try {
      store.markCopied(id)
    } catch {
      // The copy happened.
    }
    return { keyCount: rows.length, clearsInSeconds: 30 }
  })
  g.register('env:diff', ({ left, right }) => ({ rows: d.vault.items().diff(left, right) }))
  g.register('env:move-key', ({ from, to, key, replace }) => {
    d.vault.items().moveKey(from, to, key, replace === true)
    return {}
  })
  g.register('entry:totp', ({ id }) => {
    const store = d.vault.items()
    const m = store.get(id)
    if (!m || m.kind !== 'login') throw new AppError(store.has(id) ? 'CORRUPT_ENTRY' : 'NOT_FOUND')
    const s = store.readSecret(id) as LoginSecret
    if (!s.totp) throw new AppError('NOT_FOUND')
    return totpAt(s.totp, Date.now())
  })
  g.register('generator:generate', (i) => ({ value: generate(i) }))
  g.register('password:strength', ({ password }) => ({ level: ratePassword(password) }))
  g.register('entry:duplicate', ({ id }) => {
    const next = d.vault.items().duplicateEntry(id)
    d.vault.refreshPasswordAudit([next])
    return { id: next }
  })
  g.register('env:duplicate', ({ id, name, copyValues }) => ({
    id: d.vault.items().duplicateEnv(id, name, copyValues),
  }))
  g.register('entry:restore-history', ({ id, field, key, index }) => {
    d.vault.items().restoreHistory(id, field, index, key)
    d.vault.refreshPasswordAudit([id])
    return {}
  })
  g.register('entry:delete-history', ({ id, field, key, index }) => {
    d.vault.items().deleteHistory(id, field, index, key)
    return {}
  })
  g.register('entry:delete', ({ ids }) => {
    const res = d.vault.items().deleteEntries(ids)
    d.vault.refreshPasswordAudit()
    return res
  })
  g.register('env:delete', ({ id }) => d.vault.items().deleteEnv(id))
  g.register('project:delete', ({ id }) => d.vault.items().deleteProject(id))
  g.register('entry:undo-delete', ({ ids }) => {
    d.vault.items().undoDelete(ids)
    d.vault.refreshPasswordAudit()
    return {}
  })
  g.register('app:editor-dirty', ({ dirty }) => {
    d.vault.setEditorDirty(dirty)
    return {}
  })
  g.register('app:quit', () => {
    d.quit()
    return {}
  })
  g.register('app:keep-unlocked', () => {
    d.keepUnlocked()
    return {}
  })
  g.register('hotkey:set', ({ accelerator }) => {
    const r = d.rebindHotkey(accelerator)
    if (r === 'conflict') throw new AppError('HOTKEY_CONFLICT')
    if (r === 'invalid') throw new AppError('INVALID_INPUT')
    const next = { ...d.settings(), hotkey: accelerator }
    saveSettings(d.settingsPath, next)
    d.setSettings(next)
    return {}
  })
  g.register('app:platform-notices', () => ({ notices: d.notices() }))
  g.register('vault:change-password', async ({ current, next }) => {
    await d.vault.changePassword(current, next)
    return {}
  })
  g.register('vault:unlock-recovery', ({ code, newPassword }) =>
    d.vault.unlockRecovery(code, newPassword),
  )
  g.register('vault:regenerate-recovery', ({ password }) => d.vault.regenerateRecovery(password))
  g.register('backup:list', () => ({ backups: d.vault.listBackups() }))
  g.register('backup:restore', ({ index, preUpgrade }) => {
    d.vault.restoreBackup(preUpgrade ? { preUpgrade: true } : { index: index! })
    return {}
  })
  g.register('vault:set-aside-damaged', () => {
    d.vault.setAsideDamaged()
    return {}
  })
  g.register('vault:export', async ({ exportPassword }) => {
    const dest = await d.saveDialog()
    if (!dest) throw new AppError('CANCELLED')
    await d.vault.exportVault(exportPassword, dest)
    return {}
  })
  g.register('vault:import', async () => {
    const path = await d.openDialog()
    if (!path) throw new AppError('CANCELLED')
    return { importId: d.vault.importOpen(path), itemCountHidden: true as const }
  })
  g.register('vault:import-unlock', ({ importId, password }) =>
    d.vault.importUnlock(importId, password),
  )
  g.register('settings:get', () => d.settings())
  g.register('settings:set', (patch) => {
    const next: Settings = { ...d.settings() }
    if (patch.theme !== undefined) next.theme = patch.theme
    if (patch.autoLockMinutes !== undefined) next.autoLockMinutes = patch.autoLockMinutes
    if (patch.launchAtLogin !== undefined) next.launchAtLogin = patch.launchAtLogin
    // Apply first: a failed autostart write must not leave settings.json saying "on".
    if (patch.launchAtLogin !== undefined) d.setLaunchAtLogin(patch.launchAtLogin)
    saveSettings(d.settingsPath, next)
    d.setSettings(next)
    if (patch.theme !== undefined) {
      nativeTheme.themeSource = patch.theme
      d.themeChanged()
    }
    return {}
  })
}
