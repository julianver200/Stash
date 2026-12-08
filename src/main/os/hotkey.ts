// The global hotkey (PRD AC-15, AC-16). A failed registration is reported, never fatal; a
// rebind that fails keeps the previous binding.
import { globalShortcut } from 'electron'

export type HotkeyResult = 'ok' | 'conflict' | 'invalid'

export class Hotkey {
  current: string | null = null
  failed = false

  constructor(private readonly onPress: () => void) {}

  private tryRegister(accelerator: string): HotkeyResult {
    try {
      return globalShortcut.register(accelerator, this.onPress) ? 'ok' : 'conflict'
    } catch {
      return 'invalid'
    }
  }

  /** Startup: register the saved binding, remembering a failure for Settings. */
  start(accelerator: string): void {
    const r = this.tryRegister(accelerator)
    this.current = r === 'ok' ? accelerator : null
    this.failed = r !== 'ok'
  }

  /** Rebind; on any failure the previous binding is restored. */
  rebind(accelerator: string): HotkeyResult {
    const prev = this.current
    if (prev) globalShortcut.unregister(prev)
    const r = this.tryRegister(accelerator)
    if (r === 'ok') {
      this.current = accelerator
      this.failed = false
      return 'ok'
    }
    const restored = prev ? this.tryRegister(prev) === 'ok' : false
    this.current = restored ? prev : null
    this.failed = !restored
    return r
  }

  stop(): void {
    globalShortcut.unregisterAll()
  }
}
