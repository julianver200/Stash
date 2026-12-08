import { describe, expect, it } from 'vitest'
import { AutoLock } from './idle'

function harness(minutes = 1) {
  let now = 0
  let systemIdle = 0
  let unlocked = true
  let dirty = false
  const warnings: [number, boolean][] = []
  const locks: string[] = []
  const a = new AutoLock({
    now: () => now,
    systemIdleSeconds: () => systemIdle,
    autoLockMinutes: () => minutes,
    unlocked: () => unlocked,
    dirty: () => dirty,
    onWarn: (left, d) => warnings.push([left, d]),
    onLock: (r) => {
      locks.push(r)
      unlocked = false
    },
  })
  const pass = (s: number) => {
    for (let i = 0; i < s; i++) {
      now += 1000
      systemIdle += 1
      a.tick()
    }
  }
  return {
    a,
    pass,
    warnings,
    locks,
    input: () => (systemIdle = 0),
    setDirty: (d: boolean) => (dirty = d),
    relock: () => (unlocked = true),
  }
}

describe('auto-lock (PRD AC-13, AC-14)', () => {
  it('warns once at 30 s left, then locks at the auto-lock time', () => {
    const h = harness(1)
    h.pass(29)
    expect(h.warnings).toEqual([])
    h.pass(1)
    expect(h.warnings).toEqual([[30, false]])
    h.pass(29)
    expect(h.locks).toEqual([])
    expect(h.warnings).toHaveLength(1)
    h.pass(1)
    expect(h.locks).toEqual(['idle'])
  })

  it('the warning says whether an unsaved edit will be lost', () => {
    const h = harness(1)
    h.setDirty(true)
    h.pass(30)
    expect(h.warnings).toEqual([[30, true]])
  })

  it('any input resets the timer, and the warning re-arms', () => {
    const h = harness(1)
    h.pass(40)
    expect(h.warnings).toHaveLength(1)
    h.input()
    h.pass(45)
    expect(h.locks).toEqual([])
    expect(h.warnings).toHaveLength(2)
  })

  it('Keep unlocked resets the timer to the full auto-lock time', () => {
    const h = harness(1)
    h.pass(50)
    h.a.keepUnlocked()
    h.pass(29)
    expect(h.locks).toEqual([])
    h.pass(31)
    expect(h.locks).toEqual(['idle'])
  })

  it('does nothing while locked', () => {
    const h = harness(1)
    h.pass(70)
    expect(h.locks).toEqual(['idle'])
    h.pass(200)
    expect(h.locks).toEqual(['idle'])
  })

  it('follows a changed auto-lock setting', () => {
    let minutes = 1
    let now = 0
    let idle = 0
    const locks: string[] = []
    const a = new AutoLock({
      now: () => now,
      systemIdleSeconds: () => idle,
      autoLockMinutes: () => minutes,
      unlocked: () => locks.length === 0,
      dirty: () => false,
      onWarn: () => {},
      onLock: (r) => locks.push(r),
    })
    minutes = 15
    for (let i = 0; i < 120; i++) {
      now += 1000
      idle++
      a.tick()
    }
    expect(locks).toEqual([])
  })
})

describe('when the OS reports no idle time (Stage 6 review)', () => {
  it('falls back to in-app input time, so the vault still locks', () => {
    let now = 0
    let lastInput = 0
    const locks: string[] = []
    const a = new AutoLock({
      now: () => now,
      systemIdleSeconds: () => 0, // a desktop that never reports idle
      autoLockMinutes: () => 1,
      unlocked: () => locks.length === 0,
      dirty: () => false,
      onWarn: () => {},
      onLock: (r) => locks.push(r),
    })
    for (let i = 0; i < 200; i++) {
      now += 1000
      if (i === 100) {
        lastInput = now
        a.noteInput()
      }
      a.tick()
    }
    expect(locks).toEqual(['idle'])
    void lastInput
  })
})
