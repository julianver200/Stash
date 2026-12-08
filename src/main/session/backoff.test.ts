import { describe, expect, it } from 'vitest'
import { Backoff } from './backoff'

describe('unlock backoff (PRD AC-3)', () => {
  it('grows 1, 2, 4, 8, 16, then caps at 30 s', () => {
    let t = 0
    const b = new Backoff(() => t)
    const waits: number[] = []
    for (let i = 0; i < 7; i++) {
      b.fail()
      waits.push(b.secondsLeft())
      t += b.secondsLeft() * 1000
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30])
  })
  it('counts down and resets on success', () => {
    let t = 0
    const b = new Backoff(() => t)
    b.fail()
    b.fail()
    expect(b.secondsLeft()).toBe(2)
    t = 1500
    expect(b.secondsLeft()).toBe(1)
    t = 2000
    expect(b.secondsLeft()).toBe(0)
    b.reset()
    b.fail()
    expect(b.secondsLeft()).toBe(1)
  })
})
