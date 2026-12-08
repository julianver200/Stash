// settings.json (ARCHITECTURE.md 8.6): read and validated before the window exists; written
// atomically (temp file, fsync, rename) with mode 0600. It never holds a secret.
import {
  closeSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeSync,
} from 'node:fs'
import { z } from 'zod'
import type { Settings } from '../../shared/ipc/channels'

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  autoLockMinutes: 5,
  hotkey: 'CommandOrControl+Shift+Space',
  launchAtLogin: false,
}

const field = {
  theme: z.enum(['system', 'light', 'dark']),
  autoLockMinutes: z
    .number()
    .int()
    .transform((n) => Math.min(60, Math.max(1, n))),
  hotkey: z.string().min(1).max(64),
  launchAtLogin: z.boolean(),
}

export function loadSettings(path: string): Settings {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS }
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS }
  for (const [k, schema] of Object.entries(field)) {
    const r = schema.safeParse((raw as Record<string, unknown>)[k])
    if (r.success) out[k] = r.data
  }
  return out as unknown as Settings
}

export function saveSettings(path: string, settings: Settings): void {
  const tmp = `${path}.tmp`
  // A stale temp file could carry wider permissions; start from a fresh 0600 file.
  rmSync(tmp, { force: true })
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    try {
      writeSync(fd, JSON.stringify(settings, null, 2))
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, path)
  } catch (e) {
    rmSync(tmp, { force: true })
    throw e
  }
}
