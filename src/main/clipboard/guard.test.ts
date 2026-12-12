import { describe, expect, it } from 'vitest'
import { ClipboardGuard, concealmentMarker, type ClipboardPort } from './guard'

function fakeClipboard() {
  let text = ''
  let types: string[] = []
  const port: ClipboardPort = {
    write: async (value, marker) => {
      text = value
      types = ['text/plain', ...Object.keys(marker)]
    },
    readText: async () => text,
    clear: () => {
      text = ''
      types = []
    },
  }
  return { port, get: () => text, types: () => types, userCopies: (t: string) => (text = t) }
}

function timers() {
  const q: { at: number; fn: () => void }[] = []
  let now = 0
  return {
    set: (fn: () => void, ms: number) => {
      const t = { at: now + ms, fn }
      q.push(t)
      return t
    },
    cancel: (t: unknown) => {
      const i = q.indexOf(t as (typeof q)[number])
      if (i >= 0) q.splice(i, 1)
    },
    advance: async (ms: number) => {
      now += ms
      for (const t of [...q].filter((x) => x.at <= now)) {
        q.splice(q.indexOf(t), 1)
        t.fn()
      }
      await new Promise((r) => setTimeout(r, 0))
    },
  }
}

describe('clipboard guard (PRD AC-7, AC-46; ARCHITECTURE.md 8.7)', () => {
  it('writes the value with the platform concealment marker', async () => {
    const c = fakeClipboard()
    const g = new ClipboardGuard(c.port, { platform: 'linux' })
    await g.copy('s3cret')
    expect(c.get()).toBe('s3cret')
    expect(c.types()).toContain('x-kde-passwordManagerHint')
    expect(concealmentMarker('darwin')).toHaveProperty('org.nspasteboard.ConcealedType')
  })

  it('gives every Windows format data, since Electron drops an empty one', () => {
    const marker = concealmentMarker('win32')
    expect(Object.keys(marker)).toEqual([
      'ExcludeClipboardContentFromMonitorProcessing',
      'CanIncludeInClipboardHistory',
      'CanUploadToCloudClipboard',
    ])
    for (const value of Object.values(marker)) expect(value.length).toBeGreaterThan(0)
  })

  it('clears our value after 30 s and says so', async () => {
    const c = fakeClipboard()
    const t = timers()
    let cleared = 0
    const g = new ClipboardGuard(c.port, {
      platform: 'linux',
      setTimer: t.set,
      clearTimer: t.cancel,
      onCleared: () => cleared++,
    })
    await g.copy('s3cret')
    await t.advance(29_999)
    expect(c.get()).toBe('s3cret')
    await t.advance(1)
    expect(c.get()).toBe('')
    expect(cleared).toBe(1)
  })

  it('leaves the clipboard alone if the user copied something else', async () => {
    const c = fakeClipboard()
    const t = timers()
    const g = new ClipboardGuard(c.port, {
      platform: 'linux',
      setTimer: t.set,
      clearTimer: t.cancel,
    })
    await g.copy('s3cret')
    c.userCopies('my own text')
    await t.advance(30_000)
    expect(c.get()).toBe('my own text')
  })

  it('a second copy restarts the countdown', async () => {
    const c = fakeClipboard()
    const t = timers()
    const g = new ClipboardGuard(c.port, {
      platform: 'linux',
      setTimer: t.set,
      clearTimer: t.cancel,
    })
    await g.copy('one')
    await t.advance(20_000)
    await g.copy('two')
    await t.advance(20_000)
    expect(c.get()).toBe('two')
    await t.advance(10_000)
    expect(c.get()).toBe('')
  })

  it('clearNow (lock, quit) clears only our value, and keeps no plaintext', async () => {
    const c = fakeClipboard()
    const g = new ClipboardGuard(c.port, { platform: 'linux' })
    await g.copy('s3cret')
    expect(JSON.stringify(g)).not.toContain('s3cret')
    await g.clearNow()
    expect(c.get()).toBe('')
    c.userCopies('mine')
    await g.clearNow()
    expect(c.get()).toBe('mine')
  })
  it('clearSync (shutdown) clears a pending value of ours at once, and nothing otherwise', async () => {
    const c = fakeClipboard()
    const g = new ClipboardGuard(c.port, { platform: 'linux' })
    g.clearSync()
    c.userCopies('mine')
    g.clearSync()
    expect(c.get()).toBe('mine')
    await g.copy('s3cret')
    g.clearSync()
    expect(c.get()).toBe('')
  })
})
