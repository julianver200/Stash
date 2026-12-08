/** Unlock backoff (PRD AC-3): 1, 2, 4, 8, 16, then 30 s. Slows guessing at the UI only. */
export class Backoff {
  private failures = 0
  private until = 0
  constructor(private readonly now: () => number = Date.now) {}
  fail(): void {
    this.failures++
    this.until = this.now() + Math.min(30, 2 ** (this.failures - 1)) * 1000
  }
  reset(): void {
    this.failures = 0
    this.until = 0
  }
  secondsLeft(): number {
    return Math.max(0, Math.ceil((this.until - this.now()) / 1000))
  }
}
