// Post-unlock background password rating and reuse detection (AC-58, AC-59, AC-60).
// Keeps only ratings and session-keyed HMAC digests in main memory; zeroes key on lock.
import { createHmac, randomFillSync } from 'node:crypto'
import type { Meta, StrengthLevel } from '../../shared/ipc/meta'
import { ratePassword } from '../generator/strength'
import type { ItemMeta, LoginSecret } from '../vault/items'
import type { ItemStore } from '../vault/store'

const CHUNK_SIZE = 25

export class PasswordAudit {
  private sessionKey: Buffer | null = null
  private pending = false
  private runId = 0
  private readonly strengths = new Map<string, StrengthLevel>()
  private readonly hashes = new Map<string, string>()
  private readonly empty = new Set<string>()
  private reused = new Set<string>()

  isPending(): boolean {
    return this.pending
  }

  keyForTest(): Buffer | null {
    return this.sessionKey
  }

  clear(): void {
    this.runId++
    this.pending = false
    this.sessionKey?.fill(0)
    this.sessionKey = null
    this.strengths.clear()
    this.hashes.clear()
    this.empty.clear()
    this.reused.clear()
  }

  start(store: ItemStore, onDone: () => void): void {
    this.clear()
    const key = Buffer.alloc(32)
    randomFillSync(key)
    this.sessionKey = key
    const idList = store
      .list()
      .filter((m) => m.kind === 'login' && !m.damaged)
      .map((m) => m.id)
    if (idList.length === 0) {
      this.pending = false
      onDone()
      return
    }
    this.pending = true
    const run = this.runId
    let idx = 0
    const step = () => {
      if (run !== this.runId || !this.sessionKey) return
      const end = Math.min(idx + CHUNK_SIZE, idList.length)
      while (idx < end) {
        this.rateOne(store, idList[idx++]!)
      }
      this.recomputeReused(store)
      if (idx < idList.length) {
        setImmediate(step)
      } else {
        // Pick up any logins created or imported while the background pass was running.
        for (const m of store.list()) {
          if (m.kind === 'login' && !m.damaged && !this.hashes.has(m.id) && !this.empty.has(m.id)) {
            this.rateOne(store, m.id)
          }
        }
        this.recomputeReused(store)
        this.pending = false
        onDone()
      }
    }
    setImmediate(step)
  }

  onMutate(store: ItemStore, changedIds?: string[]): void {
    if (!this.sessionKey) {
      const key = Buffer.alloc(32)
      randomFillSync(key)
      this.sessionKey = key
    }
    if (changedIds) {
      for (const id of changedIds) this.rateOne(store, id)
    }
    const liveLogins = new Set<string>()
    for (const m of store.list()) {
      if (m.kind === 'login' && !m.damaged) {
        liveLogins.add(m.id)
        if (!this.pending && !this.hashes.has(m.id) && !this.empty.has(m.id)) {
          this.rateOne(store, m.id)
        }
      }
    }
    for (const id of [...this.hashes.keys()]) {
      if (!liveLogins.has(id)) {
        this.hashes.delete(id)
        this.strengths.delete(id)
      }
    }
    for (const id of [...this.empty]) {
      if (!liveLogins.has(id)) this.empty.delete(id)
    }
    this.recomputeReused(store)
  }

  overlay(id: string, meta: ItemMeta): Partial<Pick<Meta, 'passwordStrength' | 'weak' | 'reused'>> {
    if (meta.kind !== 'login') return {}
    const level = this.strengths.get(id)
    if (!level) return {}
    return {
      passwordStrength: level,
      weak: level === 'weak',
      reused: this.reused.has(id),
    }
  }

  private rateOne(store: ItemStore, id: string): void {
    if (!this.sessionKey) return
    const meta = store.get(id)
    if (!meta || meta.kind !== 'login') {
      this.hashes.delete(id)
      this.strengths.delete(id)
      this.empty.delete(id)
      return
    }
    let pw = ''
    try {
      pw = (store.readSecret(id) as LoginSecret).password
    } catch {
      return
    }
    if (pw === '') {
      this.hashes.delete(id)
      this.strengths.delete(id)
      this.empty.add(id)
      return
    }
    this.empty.delete(id)
    const level = ratePassword(pw)
    if (level) this.strengths.set(id, level)
    this.hashes.set(id, createHmac('sha256', this.sessionKey).update(pw, 'utf8').digest('hex'))
  }

  private recomputeReused(store: ItemStore): void {
    const counts = new Map<string, number>()
    for (const [id, digest] of this.hashes) {
      if (!store.get(id)) {
        this.hashes.delete(id)
        this.strengths.delete(id)
        continue
      }
      if (store.isPending(id)) continue
      counts.set(digest, (counts.get(digest) ?? 0) + 1)
    }
    const next = new Set<string>()
    for (const [id, digest] of this.hashes) {
      if (store.isPending(id)) continue
      if ((counts.get(digest) ?? 0) > 1) next.add(id)
    }
    this.reused = next
  }
}
