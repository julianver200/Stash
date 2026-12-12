// Clipboard guard (ARCHITECTURE.md 8.7). Main writes every copied value, with the platform's
// concealment marker (PRD AC-46), keeps only a SHA-256 digest, and clears the clipboard after
// 30 s, on lock, and on quit, each time only if it still holds our value (AC-7).
import { createHash, timingSafeEqual } from 'node:crypto'

export const CLEAR_AFTER_MS = 30_000

export interface ClipboardPort {
  write(value: string, marker: Record<string, string>): Promise<void>
  readText(): Promise<string>
  clear(): void
}

/**
 * Clipboard-history exclusion formats. Verified present: Linux X11 2026-11-30, macOS and Windows in
 * CI 2026-12-13. The Windows DWORD values are not read back, and Wayland is unverified.
 */
export function concealmentMarker(platform: NodeJS.Platform): Record<string, string> {
  if (platform === 'darwin') return { 'org.nspasteboard.ConcealedType': '' }
  if (platform === 'win32') {
    return {
      // Non-empty: Electron drops a custom format with no data on Windows (seen in CI 2026-12-13).
      ExcludeClipboardContentFromMonitorProcessing: '\u0000\u0000\u0000\u0000',
      CanIncludeInClipboardHistory: '\u0000\u0000\u0000\u0000',
      CanUploadToCloudClipboard: '\u0000\u0000\u0000\u0000',
    }
  }
  // Never the "web " prefix: Chromium wraps that into a custom format managers do not read.
  return { 'x-kde-passwordManagerHint': 'secret' }
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest()

interface Options {
  platform?: NodeJS.Platform
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
  onCleared?: () => void
}

export class ClipboardGuard {
  private ours: Buffer | null = null
  private timer: unknown = null
  private readonly marker: Record<string, string>
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private readonly clearTimer: (t: unknown) => void
  private readonly onCleared: () => void

  constructor(
    private readonly port: ClipboardPort,
    o: Options = {},
  ) {
    this.marker = concealmentMarker(o.platform ?? process.platform)
    this.setTimer = o.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout))
    this.onCleared = o.onCleared ?? (() => {})
  }

  async copy(value: string): Promise<void> {
    await this.port.write(value, this.marker)
    this.ours = digest(value)
    if (this.timer) this.clearTimer(this.timer)
    this.timer = this.setTimer(() => void this.clearNow().catch(() => {}), CLEAR_AFTER_MS)
  }

  /** Clears the clipboard only if it still holds the last value Stash wrote. */
  async clearNow(): Promise<void> {
    if (this.timer) this.clearTimer(this.timer)
    this.timer = null
    const ours = this.ours
    this.ours = null
    if (!ours) return
    const current = digest(await this.port.readText())
    if (timingSafeEqual(current, ours)) {
      this.port.clear()
      this.onCleared()
    }
  }

  /**
   * OS shutdown or logout: no time for the async read-back, so a pending value of ours is
   * cleared at once. At worst this also clears a later copy the user made in the last 30 s.
   */
  clearSync(): void {
    if (this.timer) this.clearTimer(this.timer)
    this.timer = null
    if (this.ours) this.port.clear()
    this.ours = null
  }

  toJSON(): object {
    return { pending: this.ours !== null }
  }
}
