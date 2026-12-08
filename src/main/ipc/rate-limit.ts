/** Token bucket: 10 per second, burst 20 (docs/technical/ipc.md, Gateway contract step 4). */
export class TokenBucket {
  private tokens: number
  private last: number
  constructor(
    private readonly now: () => number,
    private readonly capacity = 20,
    private readonly perSecond = 10,
  ) {
    this.tokens = capacity
    this.last = now()
  }
  take(): boolean {
    const t = this.now()
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) / 1000) * this.perSecond)
    this.last = t
    if (this.tokens < 1) return false
    this.tokens -= 1
    return true
  }
}
