// Idle auto-lock (PRD AC-13, AC-14). Idle is the OS idle time (no keyboard or pointer input
// anywhere), capped by the last Keep unlocked. The warning fires once, 30 s before the lock, and
// re-arms when the user comes back.
import type { LockReason } from '../../shared/ipc/channels'

export const WARN_SECONDS = 30

export interface AutoLockDeps {
  now: () => number
  systemIdleSeconds: () => number
  autoLockMinutes: () => number
  unlocked: () => boolean
  dirty: () => boolean
  onWarn: (secondsLeft: number, dirty: boolean) => void
  onLock: (reason: LockReason) => void
}

export class AutoLock {
  private keptAt: number
  private lastInput: number
  private warned = false
  /** Some desktops never report OS idle time (it stays 0). Until it does, in-app input counts. */
  private systemIdleWorks = false

  constructor(private readonly d: AutoLockDeps) {
    this.keptAt = d.now()
    this.lastInput = d.now()
  }

  /** In-app keyboard or pointer input (main sees it through the window's input events). */
  noteInput(): void {
    this.lastInput = this.d.now()
  }

  /** Resets the idle timer to the full auto-lock time (app:keep-unlocked). */
  keepUnlocked(): void {
    this.keptAt = this.d.now()
    this.warned = false
  }

  /** Called once a second by main. */
  tick(): void {
    if (!this.d.unlocked()) {
      this.warned = false
      return
    }
    const now = this.d.now()
    const sinceKept = (now - this.keptAt) / 1000
    const system = this.d.systemIdleSeconds()
    if (system > 0) this.systemIdleWorks = true
    const measured = this.systemIdleWorks ? system : (now - this.lastInput) / 1000
    const idle = Math.min(measured, sinceKept)
    const left = Math.round(this.d.autoLockMinutes() * 60 - idle)
    if (left <= 0) {
      this.warned = false
      this.d.onLock('idle')
      return
    }
    if (left <= WARN_SECONDS) {
      if (!this.warned) {
        this.warned = true
        this.d.onWarn(left, this.d.dirty())
      }
    } else this.warned = false
  }
}
